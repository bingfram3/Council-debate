const fastify = require('fastify');
const path = require('node:path');
const { openDatabase } = require('./storage/database-postgres');
const { ProviderManager } = require('./providers/provider-manager');
const { runIntelligenceLoop } = require('./engine/intelligence-loop');
const { validate } = require('./security/validation');
const { calculateMissionMetrics } = require('./mission/mission-metrics');
const { BENCHMARKS, recordBenchmark } = require('./benchmark/runner');
const { safeFetch } = require('./research/url-safety');
const { runTool, TOOL_REGISTRY } = require('./tools/tool-registry');
const PDFDocument = require('pdfkit');
const { createRateLimiter } = require('./security/rate-limit');
const { safeLogError } = require('./security/safe-logger');
const { reserve, complete, abandon } = require('./security/idempotency');
const { createAuth } = require('./security/auth');
const { createLocalAccess } = require('./security/local-access');
const { forgetAll } = require('./security/secrets');
const crypto = require('node:crypto');
const fs = require('node:fs');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.resolve(ROOT, process.env.COUNCIL_DATA_DIR || 'data');
const SECRET_FILE = path.join(DATA_DIR, 'providers.local.json');

let db;
let providerManager;
let auth;
let localAccess;
let abortControllers = new Map();
let pauseStates = new Map();
let rateLimiter;
let app;

function createApp() {
  if (app) return app;

  db = openDatabase(process.env.DATABASE_URL);
  db.prepare("UPDATE jobs SET status='interrupted', finished_at=? WHERE status IN ('planning','running','cancelling')")
    .run(new Date().toISOString());
  db.prepare("UPDATE sessions SET status='interrupted', updated_at=? WHERE status IN ('queued','planning','running','cancelling')")
    .run(new Date().toISOString());

  providerManager = new ProviderManager({ db, secretFile: SECRET_FILE });
  auth = createAuth();
  localAccess = createLocalAccess('0.0.0.0', 0);
  rateLimiter = createRateLimiter({ limit: 300, windowMs: 60000 });

  app = fastify({
    logger: false,
    bodyLimit: 1024 * 1024,
    trustProxy: true
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!rateLimiter(request, reply)) return reply;
    if (!localAccess.validateRequest(request, reply)) {
      return reply;
    }
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    reply.header('cross-origin-opener-policy', 'same-origin');
    reply.header('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
    if (request.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    const status = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 500;
    if (status >= 500) safeLogError(error);
    reply.code(status).send({
      error: {
        code: error.code || (status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR'),
        message: status >= 500 ? 'The Council service encountered an error.' : error.message
      }
    });
  });

  return app;
}

function registerRoutes(app) {
  const { ProviderManager } = require('./providers/provider-manager');
  const { runIntelligenceLoop } = require('./engine/intelligence-loop');
  const { validate } = require('./security/validation');
  const { calculateMissionMetrics } = require('./mission/mission-metrics');
  const { BENCHMARKS, recordBenchmark } = require('./benchmark/runner');
  const { safeFetch } = require('./research/url-safety');
  const { runTool, TOOL_REGISTRY } = require('./tools/tool-registry');
  const PDFDocument = require('pdfkit');
  const { createRateLimiter } = require('./security/rate-limit');
  const { safeLogError } = require('./security/safe-logger');
  const { reserve, complete, abandon } = require('./security/idempotency');
  const { createAuth } = require('./security/auth');
  const { createLocalAccess } = require('./security/local-access');
  const { forgetAll } = require('./security/secrets');
  const crypto = require('node:crypto');
  const fs = require('node:fs');
  const path = require('node:path');

  function jsonValue(value, fallback) {
    try {
      return JSON.parse(value || fallback);
    } catch {
      return fallback === '{}' ? {} : [];
    }
  }

  function safeJob(job) {
    if (!job) return null;
    return {
      id: job.id,
      sessionId: job.session_id,
      status: job.status,
      createdAt: job.created_at,
      startedAt: job.started_at,
      finishedAt: job.finished_at,
      cancelledAt: job.cancelled_at,
      budgetLimit: jsonValue(job.budget_limit, '{}'),
      usageSummary: jsonValue(job.usage_summary_json, '{}'),
      errorSummary: job.error_summary
    };
  }

  function saveEvent(jobId, eventType, payload) {
    db.prepare(`
      INSERT INTO job_events(job_id, event_type, payload_json, created_at)
      VALUES (?, ?, ?, ?)
    `).run(jobId, eventType, JSON.stringify(payload), new Date().toISOString());
  }

  const now = () => new Date().toISOString();

  app.get('/api/health', async () => ({
    status: 'ok',
    database: 'connected',
    providerKeyFile: process.env.DATABASE_URL ? 'postgres-secrets' : 'plaintext-local-file'
  }));

  app.get('/api/providers', async () => ({
    providers: providerManager.list(),
    presets: providerManager.presets()
  }));

  app.put('/api/providers/:id/config', async (request, reply) => {
    const body = request.body || {};
    const validation = validate('providerConfig', body);
    if (!validation.valid) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: validation.errors.join('; ') } });
    }
    const id = providerManager.upsertConfig({
      id: request.params.id,
      providerType: body.providerType,
      displayName: body.displayName,
      modelId: body.modelId,
      baseUrl: body.baseUrl,
      capabilities: body.capabilities
    });
    return { id, configured: providerManager.getProfile(id)?.key ? true : false };
  });

  app.put('/api/providers/:id/secret', async (request, reply) => {
    const key = request.body?.key;
    if (typeof key !== 'string' || key.trim().length < 8) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'A valid API key is required.' } });
    }
    providerManager.setSecret(request.params.id, key);
    return { configured: true };
  });

  app.delete('/api/providers/:id/secret', async (request) => {
    providerManager.removeSecret(request.params.id);
    return { configured: false };
  });

  app.delete('/api/providers/:id/config', async (request) => {
    providerManager.removeConfig(request.params.id);
    return { deleted: true };
  });

  app.delete('/api/providers/secrets', async () => {
    forgetAll(SECRET_FILE);
    db.prepare('UPDATE provider_profiles SET secret_reference=NULL, updated_at=?').run(now());
    return { configured: false };
  });

  app.post('/api/providers/:id/test', async (request, reply) => {
    try {
      return await providerManager.test(request.params.id);
    } catch (error) {
      return reply.code(400).send({
        error: { code: error.code || 'PROVIDER_TEST_FAILED', message: error.message }
      });
    }
  });

  app.post('/api/providers/import-legacy', async (request, reply) => {
    const rows = request.body?.providers;
    if (!Array.isArray(rows) || rows.length > 10) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Providers must be an array of 1–10 rows.' } });
    }
    const imported = [];
    for (const row of rows) {
      if (!row.providerType || !row.modelId || typeof row.key !== 'string') {
        return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Each provider needs providerType, modelId, and key.' } });
      }
      const id = providerManager.upsertConfig({
        providerType: row.providerType,
        displayName: row.displayName,
        modelId: row.modelId,
        baseUrl: row.baseUrl,
        capabilities: row.capabilities
      });
      providerManager.setSecret(id, row.key);
      imported.push(id);
    }
    return { imported };
  });

  app.post('/api/jobs', async (request, reply) => {
    const body = request.body || {};
    const idempotencyKey = request.headers['idempotency-key'];
    let reservation;
    if (idempotencyKey) {
      try {
        reservation = reserve(db, 'POST /api/jobs', idempotencyKey, body);
      } catch (error) {
        return reply.code(409).send({ error: { code: error.code, message: error.message } });
      }
      if (!reservation.reserved) {
        return reply.code(reservation.existing.statusCode).send(reservation.existing.body);
      }
    }
    const validation = validate('job', body);
    if (!validation.valid) {
      if (idempotencyKey) abandon(db, 'POST /api/jobs', idempotencyKey);
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: validation.errors.join('; ') } });
    }
    const task = typeof body.task === 'string' ? body.task.trim() : '';
    if (!task || task.length > 20000) {
      if (idempotencyKey) abandon(db, 'POST /api/jobs', idempotencyKey);
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Task is required and must be at most 20,000 characters.' } });
    }
    const providerIds = Array.isArray(body.providerIds) ? body.providerIds.slice(0, 10) : [];
    if (!providerIds.length) {
      if (idempotencyKey) abandon(db, 'POST /api/jobs', idempotencyKey);
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'At least one provider is required.' } });
    }
    const depth = Number(body.depth || 2);
    const nowStr = now();
    const sessionId = crypto.randomUUID();
    const jobId = crypto.randomUUID();
    const settings = {
      task,
      providerIds,
      depth,
      maxIterations: body.maxIterations || 3,
      mode: body.mode || 'answer',
      language: body.language || '',
      autonomy: body.autonomy || 'guided',
      maxTokens: body.maxTokens || 100000,
      maxProviderTokens: body.maxProviderTokens || 40000,
      roleConfig: body.roleConfig || {},
      autonomyScope: body.autonomyScope || {},
      maxRuntimeMs: body.maxRuntimeMs || 180000
    };
    db.prepare(`
      INSERT INTO sessions(id, title, created_at, updated_at, status, task_blueprint_json, final_output, settings_json)
      VALUES (?, ?, ?, ?, 'queued', NULL, NULL, ?)
    `).run(sessionId, task.slice(0, 80), nowStr, nowStr, JSON.stringify(settings));
    db.prepare(`
      INSERT INTO jobs(id, session_id, status, created_at, budget_limit, usage_summary_json, error_summary)
      VALUES (?, ?, 'queued', ?, ?, '{}', NULL)
    `  ).run(jobId, sessionId, nowStr, JSON.stringify({
      maxRuntimeMs: body.maxRuntimeMs || 180000,
      roleConfig: body.roleConfig || {},
      maxIterations: body.maxIterations || 3,
      maxTokens: body.maxTokens || 100000,
      maxProviderTokens: body.maxProviderTokens || 40000
    }));
    saveEvent(jobId, 'job.created', { status: 'queued', providerIds });

    const controller = new AbortController();
    abortControllers.set(jobId, controller);
    const pauseState = {
      requested: false,
      resolve: null,
      wait: null
    };
    pauseStates.set(jobId, pauseState);
    Promise.resolve(runIntelligenceLoop({
      db,
      providerManager,
      jobId,
      task,
      providerIds,
      depth,
      maxIterations: body.maxIterations || 3,
      mode: body.mode || 'answer',
      language: body.language || '',
      maxRuntimeMs: body.maxRuntimeMs || 180000,
      abortSignal: controller.signal,
      pauseState
    })).catch(error => {
      const cancelled = error.code === 'CANCELLED';
      const status = cancelled ? 'cancelled' : 'failed';
      db.prepare("UPDATE jobs SET status=?, finished_at=?, error_summary=? WHERE id=?")
        .run(status, now(), error.message, jobId);
      db.prepare(`
        UPDATE sessions SET status=?, updated_at=? WHERE id=(
          SELECT session_id FROM jobs WHERE id=?
        )
      `).run(status, now(), jobId);
      saveEvent(jobId, cancelled ? 'job.cancelled' : 'job.failed', {
        code: error.code || 'FAILED',
        message: error.message
      });
    }).finally(() => {
      abortControllers.delete(jobId);
      pauseStates.delete(jobId);
    });

    const response = { id: jobId, sessionId, status: 'queued' };
    if (idempotencyKey) complete(db, 'POST /api/jobs', idempotencyKey, 202, response);
    return reply.code(202).send(response);
  });

  app.get('/api/jobs/:id', async (request, reply) => {
    const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(request.params.id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(job.session_id);
    return { job: safeJob(job), session: session ? {
      id: session.id,
      title: session.title,
      status: session.status,
      taskBlueprint: jsonValue(session.task_blueprint_json, '{}'),
      finalOutput: session.final_output,
      settings: jsonValue(session.settings_json, '{}')
    } : null };
  });

  app.get('/api/jobs/:id/stages', async (request) => ({
    stages: db.prepare('SELECT * FROM stages WHERE job_id=? ORDER BY started_at').all(request.params.id)
  }));

  app.get('/api/jobs/:id/candidates', async (request) => ({
    candidates: db.prepare('SELECT * FROM candidates WHERE job_id=? ORDER BY created_at').all(request.params.id).map(row => ({
      ...row,
      assumptions: jsonValue(row.assumptions_json, '[]'),
      advantages: jsonValue(row.advantages_json, '[]'),
      weaknesses: jsonValue(row.weaknesses_json, '[]'),
      risks: jsonValue(row.risks_json, '[]'),
      testsNeeded: jsonValue(row.tests_needed_json, '[]'),
      evidence: jsonValue(row.evidence_json, '[]'),
      noveltyAssessment: jsonValue(row.novelty_assessment_json, '{}'),
      evaluationSummary: jsonValue(row.evaluation_summary_json, '{}')
    }))
  }));

  app.get('/api/jobs/:id/subtasks', async (request) => ({
    subtasks: db.prepare('SELECT * FROM subtasks WHERE job_id=? ORDER BY created_at').all(request.params.id)
  }));

  app.get('/api/jobs/:id/relationships', async (request) => ({
    relationships: db.prepare('SELECT * FROM candidate_relationships WHERE job_id=? ORDER BY created_at').all(request.params.id)
  }));

  app.get('/api/jobs/:id/requirement-coverage', async (request) => ({
    coverage: db.prepare('SELECT * FROM requirement_coverage WHERE job_id=? ORDER BY requirement_id').all(request.params.id)
  }));

  app.get('/api/jobs/:id/exploration-runs', async (request) => ({
    explorationRuns: db.prepare(
      'SELECT * FROM exploration_runs WHERE job_id=? ORDER BY created_at'
    ).all(request.params.id)
  }));

  app.get('/api/jobs/:id/benchmark-runs', async (request) => ({
    benchmarkRuns: db.prepare('SELECT * FROM benchmark_runs WHERE job_id=? ORDER BY created_at').all(request.params.id)
  }));

  app.get('/api/jobs/:id/research-queries', async (request) => ({
    researchQueries: db.prepare(
      'SELECT * FROM research_queries WHERE job_id=? ORDER BY created_at'
    ).all(request.params.id)
  }));

  app.get('/api/jobs/:id/research-gaps', async (request) => ({
    researchGaps: db.prepare(
      'SELECT * FROM research_gaps WHERE job_id=? ORDER BY created_at'
    ).all(request.params.id)
  }));

  app.get('/api/jobs/:id/fact-check-runs', async (request) => ({
    factCheckRuns: db.prepare(
      'SELECT * FROM fact_check_runs WHERE job_id=? ORDER BY created_at'
    ).all(request.params.id)
  }));

  app.get('/api/jobs/:id/contradictions', async (request) => ({
    contradictions: db.prepare(
      'SELECT * FROM claim_contradictions WHERE job_id=? ORDER BY created_at'
    ).all(request.params.id)
  }));

  app.get('/api/jobs/:id/unresolved-claims', async (request) => ({
    unresolvedClaims: db.prepare(
      'SELECT * FROM unresolved_claims WHERE job_id=? ORDER BY created_at'
    ).all(request.params.id)
  }));

  app.get('/api/jobs/:id/failure-records', async (request) => ({
    failureRecords: db.prepare('SELECT * FROM failure_records WHERE job_id=? ORDER BY created_at').all(request.params.id)
  }));

  app.get('/api/jobs/:id/metrics', async (request) => ({
    metrics: calculateMissionMetrics(db, request.params.id)
  }));

  app.get('/api/jobs/:id/roles', async (request) => ({
    assignments: db.prepare('SELECT * FROM role_assignments WHERE job_id=? ORDER BY role_id').all(request.params.id),
    performance: db.prepare('SELECT * FROM role_performance WHERE job_id=? ORDER BY created_at').all(request.params.id)
  }));

  app.get('/api/benchmarks', async () => ({
    benchmarks: Object.values(BENCHMARKS)
  }));

  app.post('/api/benchmarks/:id/run', async (request, reply) => {
    const benchmark = BENCHMARKS[request.params.id];
    if (!benchmark) return reply.code(404).send({ error: { code: 'UNKNOWN_BENCHMARK', message: 'Benchmark not found.' } });
    const job = db.prepare('SELECT id FROM jobs WHERE id=?').get(request.body?.jobId);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    const result = {
      benchmarkId: benchmark.id,
      baselineType: request.body?.baselineType || 'previous-council',
      rubric: benchmark.rubric,
      constraints: benchmark.constraints,
      successCriteria: benchmark.successCriteria,
      uncertainty: 'No external human baseline was used.'
    };
    recordBenchmark(db, job.id, benchmark.id, result.baselineType, result, request.body?.sampleSize || 1);
    return { recorded: true, result };
  });

  for (const [route, table] of [
    ['sources', 'sources'],
    ['claims', 'claims'],
    ['experiments', 'experiments'],
    ['decisions', 'decisions'],
    ['approvals', 'approvals']
  ]) {
    app.get(`/api/jobs/:id/${route}`, async (request) => ({
      [route]: db.prepare(`SELECT * FROM ${table} WHERE job_id=?`).all(request.params.id)
    }));
  }

  app.post('/api/jobs/:id/approvals', async (request, reply) => {
    const job = db.prepare('SELECT id FROM jobs WHERE id=?').get(request.params.id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    const actionSummary = typeof request.body?.actionSummary === 'string'
      ? request.body.actionSummary.slice(0, 500)
      : '';
    if (!actionSummary) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'actionSummary is required.' } });
    }
    const id = crypto.randomUUID();
    const nowStr = now();
    db.prepare(`
      INSERT INTO approvals(
        id, job_id, stage_id, action_summary, requested_permissions_json,
        status, requested_at, expires_at, decided_at
      ) VALUES (?, ?, NULL, ?, ?, 'pending', ?, ?, NULL)
    `).run(
      id, request.params.id, actionSummary,
      JSON.stringify(request.body?.requestedPermissions || {}),
      nowStr, new Date(Date.now() + 10 * 60 * 1000).toISOString()
    );
    return { id, status: 'pending' };
  });

  app.post('/api/tools/run', async (request, reply) => {
    const body = request.body || {};
    const approval = db.prepare('SELECT * FROM approvals WHERE id=?').get(body.approvalId);
    if (!approval) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Approval not found.' } });
    if (approval.status !== 'approved') {
      return reply.code(409).send({ error: { code: 'APPROVAL_REQUIRED', message: 'The tool action is not approved.' } });
    }
    const tool = TOOL_REGISTRY[body.toolName];
    if (!tool) return reply.code(400).send({ error: { code: 'UNKNOWN_TOOL', message: 'Tool is not registered.' } });
    const job = db.prepare('SELECT id, session_id FROM jobs WHERE id=?').get(approval.job_id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    const session = db.prepare('SELECT settings_json FROM sessions WHERE id=?').get(job.session_id);
    const settings = jsonValue(session?.settings_json, '{}');
    if (body.toolName === 'sandboxed-node' && settings.autonomy !== 'manual' && settings.autonomy !== 'guided') {
      return reply.code(403).send({ error: { code: 'AUTONOMY_BLOCKED', message: 'Sandboxed code requires Guided or Manual approval.' } });
    }
    const runId = crypto.randomUUID();
    const startedAt = now();
    db.prepare(`
      INSERT INTO tool_runs(
        id, job_id, stage_id, tool_name, permission_scope, input_summary_json,
        output_ref, status, started_at, finished_at, error_summary
      ) VALUES (?, ?, NULL, ?, ?, ?, NULL, 'running', ?, NULL, NULL)
    `).run(
      runId, approval.job_id, body.toolName, tool.permissionScope,
      JSON.stringify({ inputKeys: Object.keys(body.input || {}) }), startedAt
    );
    try {
      const output = await runTool(body.toolName, body.input || {});
      db.prepare(`
        UPDATE tool_runs SET output_ref=?, status='succeeded', finished_at=? WHERE id=?
      `).run(JSON.stringify(output).slice(0, 20000), now(), runId);
      return { id: runId, status: 'succeeded', output };
    } catch (error) {
      db.prepare(`
        UPDATE tool_runs SET status='failed', finished_at=?, error_summary=? WHERE id=?
      `).run(now(), error.message.slice(0, 500), runId);
      return reply.code(400).send({ error: { code: error.code || 'TOOL_FAILED', message: error.message } });
    }
  });

  app.post('/api/research/fetch', async (request, reply) => {
    const body = request.body || {};
    const job = db.prepare('SELECT id FROM jobs WHERE id=?').get(body.jobId);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    try {
      const result = await safeFetch(body.url);
      const id = crypto.randomUUID();
      db.prepare(`
        INSERT INTO sources(
          id, job_id, url, title, publisher, published_at, retrieved_at,
          excerpt, source_type, quality_notes
        ) VALUES (?, ?, ?, NULL, NULL, NULL, ?, ?, 'fetched', 'Fetched through bounded URL safety checks.')
      `).run(id, body.jobId, result.url, now(), result.text.slice(0, 5000), result.contentType);
      return { id, url: result.url, contentType: result.contentType, bytes: result.bytes, text: result.text.slice(0, 5000) };
    } catch (error) {
      return reply.code(400).send({ error: { code: 'UNSAFE_URL', message: error.message } });
    }
  });

  app.post('/api/sessions/:id/duplicate', async (request, reply) => {
    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(request.params.id);
    if (!session) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Session not found.' } });
    const id = crypto.randomUUID();
    const nowStr = now();
    db.prepare(`
      INSERT INTO sessions(
        id, title, created_at, updated_at, status, task_blueprint_json,
        final_output, settings_json
      ) VALUES (?, ?, ?, ?, 'duplicated', ?, ?, ?)
    `).run(
      id, `${session.title} (copy)`, nowStr, nowStr, session.task_blueprint_json,
      session.final_output, session.settings_json
    );
    return { id, status: 'duplicated' };
  });

  app.get('/api/sessions/:id/pdf', async (request, reply) => {
    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(request.params.id);
    if (!session) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Session not found.' } });
    const chunks = [];
    const document = new PDFDocument({ margin: 50 });
    document.on('data', chunk => chunks.push(chunk));
    const completed = new Promise((resolve, reject) => {
      document.on('end', resolve);
      document.on('error', reject);
    });
    document.fontSize(22).text(session.title || 'Council answer');
    document.moveDown();
    document.fontSize(12).text(session.final_output || 'No final answer was produced.', {
      width: 495,
      lineGap: 3
    });
    document.end();
    await completed;
    return reply.type('application/pdf').send(Buffer.concat(chunks));
  });

  app.post('/api/backup', async () => {
    const backupDir = path.join(DATA_DIR, 'backups');
    fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });
    const file = path.join(backupDir, `council-${Date.now()}.sqlite`);
    db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    return { file: path.basename(file), createdAt: now() };
  });

  app.post('/api/restore', async (request, reply) => {
    const fileName = request.body?.file;
    if (!/^[a-zA-Z0-9_.-]+\.sqlite$/.test(fileName || '')) {
      return reply.code(400).send({ error: { code: 'INVALID_BACKUP', message: 'Invalid backup filename.' } });
    }
    const file = path.join(DATA_DIR, 'backups', fileName);
    if (!fs.existsSync(file)) {
      return reply.code(404).send({ error: { code: 'BACKUP_NOT_FOUND', message: 'Backup not found.' } });
    }
    const tables = [
      'schema_migrations', 'sessions', 'jobs', 'stages', 'candidates', 'sources',
      'research_queries', 'research_gaps', 'fact_check_runs',
      'debate_rounds', 'evaluator_runs',
      'claim_contradictions', 'unresolved_claims',
      'claims', 'experiments', 'evaluations', 'decisions', 'usage',
      'exploration_runs', 'candidate_relationships', 'requirement_coverage',
      'job_events', 'tool_runs', 'approvals', 'provider_profiles', 'settings',
      'subtasks', 'benchmark_runs'
    ];
    db.exec('PRAGMA foreign_keys = OFF');
    try {
      db.prepare('ATTACH DATABASE ? AS restore_backup').run(file);
      db.exec('BEGIN IMMEDIATE');
      for (const table of tables) {
        db.prepare(`DELETE FROM main.${table}`).run();
        db.prepare(`INSERT INTO main.${table} SELECT * FROM restore_backup.${table}`).run();
      }
      db.exec('COMMIT');
      db.prepare('DETACH DATABASE restore_backup').run();
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      try {
        db.prepare('DETACH DATABASE restore_backup').run();
      } catch {}
      throw error;
    } finally {
      db.exec('PRAGMA foreign_keys = ON');
    }
    return { restored: true, file: fileName };
  });

  app.post('/api/jobs/:id/cancel', async (request, reply) => {
    const idempotencyKey = request.headers['idempotency-key'];
    let reservation;
    if (idempotencyKey) {
      try {
        reservation = reserve(db, 'POST /api/jobs/:id/cancel', idempotencyKey, { id: request.params.id });
      } catch (error) {
        return reply.code(409).send({ error: { code: error.code, message: error.message } });
      }
      if (!reservation.reserved) {
        return reply.code(reservation.existing.statusCode).send(reservation.existing.body);
      }
    }
    const job = db.prepare('SELECT status FROM jobs WHERE id=?').get(request.params.id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    if (['completed', 'failed', 'cancelled'].includes(job.status)) {
      const response = { status: job.status };
      if (idempotencyKey) complete(db, 'POST /api/jobs/:id/cancel', idempotencyKey, 200, response);
      return response;
    }
    const controller = abortControllers.get(request.params.id);
    if (controller) controller.abort();
    db.prepare("UPDATE jobs SET status='cancelling', cancelled_at=? WHERE id=?").run(now(), request.params.id);
    saveEvent(request.params.id, 'job.cancelled', { status: 'cancelling' });
    const response = { status: 'cancelling' };
    if (idempotencyKey) complete(db, 'POST /api/jobs/:id/cancel', idempotencyKey, 200, response);
    return response;
  });

  app.post('/api/approvals/:id/decision', async (request, reply) => {
    const idempotencyKey = request.headers['idempotency-key'];
    let reservation;
    if (idempotencyKey) {
      try {
        reservation = reserve(db, 'POST /api/approvals/:id/decision', idempotencyKey, {
          id: request.params.id,
          decision: request.body?.decision
        });
      } catch (error) {
        return reply.code(409).send({ error: { code: error.code, message: error.message } });
      }
      if (!reservation.reserved) {
        return reply.code(reservation.existing.statusCode).send(reservation.existing.body);
      }
    }
    const approval = db.prepare('SELECT id, status FROM approvals WHERE id=?').get(request.params.id);
    if (!approval) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Approval not found.' } });
    if (approval.status !== 'pending') {
      return reply.code(409).send({ error: { code: 'APPROVAL_ALREADY_DECIDED', message: 'Approval was already decided.' } });
    }
    const status = request.body?.decision === 'approved' ? 'approved' : request.body?.decision === 'rejected' ? 'rejected' : null;
    if (!status) return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Decision must be approved or rejected.' } });
    db.prepare("UPDATE approvals SET status=?, decided_at=? WHERE id=?")
      .run(status, now(), request.params.id);
    const response = { id: request.params.id, status };
    if (idempotencyKey) complete(db, 'POST /api/approvals/:id/decision', idempotencyKey, 200, response);
    return response;
  });

  app.post('/api/jobs/:id/pause', async (request, reply) => {
    const job = db.prepare('SELECT status FROM jobs WHERE id=?').get(request.params.id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    if (!['queued', 'planning', 'running'].includes(job.status)) {
      return reply.code(409).send({ error: { code: 'PAUSE_UNAVAILABLE', message: 'Pause is unavailable for this job state.' } });
    }
    const pauseState = pauseStates.get(request.params.id);
    if (pauseState) pauseState.requested = true;
    db.prepare("UPDATE jobs SET status='paused' WHERE id=?").run(request.params.id);
    return { status: 'paused' };
  });

  app.post('/api/jobs/:id/resume', async (request, reply) => {
    const idempotencyKey = request.headers['idempotency-key'];
    let reservation;
    if (idempotencyKey) {
      try {
        reservation = reserve(db, 'POST /api/jobs/:id/resume', idempotencyKey, { id: request.params.id });
      } catch (error) {
        return reply.code(409).send({ error: { code: error.code, message: error.message } });
      }
      if (!reservation.reserved) {
        return reply.code(reservation.existing.statusCode).send(reservation.existing.body);
      }
    }
    const job = db.prepare('SELECT status FROM jobs WHERE id=?').get(request.params.id);
    if (!job) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Job not found.' } });
    if (!['paused', 'interrupted'].includes(job.status)) {
      return reply.code(409).send({ error: { code: 'RESUME_UNAVAILABLE', message: 'Only a paused or interrupted job can be resumed.' } });
    }
    const pauseState = pauseStates.get(request.params.id);
    if (pauseState) {
      pauseState.requested = false;
      pauseState.resolve?.();
    }
    if (job.status === 'interrupted') {
      const session = db.prepare(`
        SELECT settings_json FROM sessions WHERE id=(SELECT session_id FROM jobs WHERE id=?)
      `).get(request.params.id);
      const settings = jsonValue(session?.settings_json, '{}');
      if (!settings.task || !Array.isArray(settings.providerIds) || settings.providerIds.length < 3) {
        return reply.code(409).send({ error: { code: 'RESUME_UNAVAILABLE', message: 'Resume context is incomplete.' } });
      }
      const controller = new AbortController();
      abortControllers.set(request.params.id, controller);
      const pauseState = { requested: false, resolve: null, wait: null };
      pauseStates.set(request.params.id, pauseState);
      db.prepare("UPDATE jobs SET status='running', finished_at=NULL, error_summary=NULL WHERE id=?")
        .run(request.params.id);
      Promise.resolve(runIntelligenceLoop({
        db,
        providerManager,
        jobId: request.params.id,
        task: settings.task,
        providerIds: settings.providerIds,
        depth: settings.depth || 2,
        maxIterations: settings.maxIterations || 3,
        mode: settings.mode || 'answer',
        language: settings.language || '',
        maxRuntimeMs: settings.maxRuntimeMs || 180000,
        roleConfig: settings.roleConfig || {},
        abortSignal: controller.signal,
        pauseState,
        resume: true
      })).catch(error => {
        const status = error.code === 'CANCELLED' ? 'cancelled' : 'failed';
        db.prepare("UPDATE jobs SET status=?, finished_at=?, error_summary=? WHERE id=?")
          .run(status, now(), error.message, request.params.id);
      }).finally(() => {
        abortControllers.delete(request.params.id);
        pauseStates.delete(request.params.id);
      });
      const response = { status: 'running', resumed: true };
      if (idempotencyKey) complete(db, 'POST /api/jobs/:id/resume', idempotencyKey, 200, response);
      return response;
    }
    db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(request.params.id);
    const response = { status: 'running', resumed: false };
    if (idempotencyKey) complete(db, 'POST /api/jobs/:id/resume', idempotencyKey, 200, response);
    return response;
  });

  app.get('/api/jobs/:id/events', async (request, reply) => {
    const token = request.query.token;
    if (token !== localAccess.token) {
      return reply.code(403).send({ error: { code: 'INVALID_REQUEST_TOKEN', message: 'Invalid local request token.' } });
    }
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-content-type-options': 'nosniff'
    });
    let lastId = Number(request.headers['last-event-id'] || request.query.lastEventId || 0);
    const send = () => {
      const rows = db.prepare('SELECT id, event_type, payload_json FROM job_events WHERE job_id=? AND id>? ORDER BY id')
        .all(request.params.id, lastId);
      for (const row of rows) {
        reply.raw.write(`id: ${row.id}\nevent: ${row.event_type}\ndata: ${row.payload_json}\n\n`);
        lastId = row.id;
      }
    };
    send();
    const timer = setInterval(() => {
      send();
      reply.raw.write(': heartbeat\n\n');
    }, 2000);
    reply.raw.on('close', () => clearInterval(timer));
    return reply;
  });

  app.get('/api/sessions', async (request) => {
    const query = String(request.query.query || '').trim();
    const sessions = query
      ? db.prepare(`
          SELECT id, title, created_at, updated_at, status
          FROM sessions
          WHERE title LIKE ? OR task_blueprint_json LIKE ?
          ORDER BY updated_at DESC
        `).all(`%${query}%`, `%${query}%`)
      : db.prepare('SELECT id, title, created_at, updated_at, status FROM sessions ORDER BY updated_at DESC').all();
    return { sessions };
  });

  app.get('/api/sessions/:id', async (request, reply) => {
    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(request.params.id);
    if (!session) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Session not found.' } });
    const jobs = db.prepare('SELECT id, status, created_at, finished_at FROM jobs WHERE session_id=? ORDER BY created_at').all(session.id);
    return {
      session: {
        id: session.id,
        title: session.title,
        status: session.status,
        createdAt: session.created_at,
        updatedAt: session.updated_at,
        taskBlueprint: jsonValue(session.task_blueprint_json, '{}'),
        finalOutput: session.final_output,
        settings: jsonValue(session.settings_json, '{}'),
        jobs
      }
    };
  });

  app.patch('/api/sessions/:id', async (request, reply) => {
    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(request.params.id);
    if (!session) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Session not found.' } });
    const title = typeof request.body?.title === 'string' ? request.body.title.trim() : '';
    if (!title || title.length > 200) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Title must be 1-200 characters.' } });
    }
    db.prepare('UPDATE sessions SET title=?, updated_at=? WHERE id=?').run(title, now(), request.params.id);
    return { id: request.params.id, title };
  });

  app.delete('/api/sessions/:id', async (request, reply) => {
    const result = db.prepare('DELETE FROM sessions WHERE id=?').run(request.params.id);
    if (!result.changes) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Session not found.' } });
    return { deleted: true };
  });

  app.get('/api/sessions/:id/usage', async (request, reply) => {
    const session = db.prepare('SELECT * FROM sessions WHERE id=?').get(request.params.id);
    if (!session) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Session not found.' } });
    const jobs = db.prepare('SELECT id FROM jobs WHERE session_id=?').all(request.params.id);
    let totalTokens = 0;
    let totalCost = 0;
    const byProvider = {};
    const byJob = {};
    for (const job of jobs) {
      const usage = db.prepare('SELECT * FROM usage WHERE job_id=?').all(job.id);
      let jobTokens = 0;
      let jobCost = 0;
      for (const u of usage) {
        const tokens = (u.input_tokens || 0) + (u.output_tokens || 0);
        totalTokens += tokens;
        jobTokens += tokens;
        if (u.actual_cost) {
          totalCost += u.actual_cost;
          jobCost += u.actual_cost;
        } else if (u.estimated_cost) {
          totalCost += u.estimated_cost;
          jobCost += u.estimated_cost;
        }
        const provider = u.provider_id;
        byProvider[provider] = (byProvider[provider] || 0) + tokens;
      }
      byJob[job.id] = { tokens: jobTokens, cost: jobCost };
    }
    return { sessionId: request.params.id, totalTokens, totalCost, byProvider, byJob };
  });

  app.get('/api/presets', async () => {
    const presets = db.prepare('SELECT key, value_json FROM settings WHERE key LIKE "preset_%"').all();
    return { presets: presets.map(p => ({ name: p.key.replace('preset_', ''), config: jsonValue(p.value_json, '{}') })) };
  });

  app.post('/api/presets', async (request, reply) => {
    const { name, config } = request.body || {};
    if (!name || typeof name !== 'string' || !/^[a-zA-Z0-9_-]{1,50}$/.test(name)) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Preset name must be alphanumeric with underscores/hyphens.' } });
    }
    if (!config || typeof config !== 'object') {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Config must be an object.' } });
    }
    const key = `preset_${name}`;
    const nowStr = now();
    db.prepare(`
      INSERT INTO settings(key, value_json, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at
    `).run(key, JSON.stringify(config), nowStr);
    return { name, saved: true };
  });

  app.delete('/api/presets/:name', async (request, reply) => {
    const name = request.params.name;
    if (!/^[a-zA-Z0-9_-]{1,50}$/.test(name)) {
      return reply.code(400).send({ error: { code: 'INVALID_REQUEST', message: 'Invalid preset name.' } });
    }
    const key = `preset_${name}`;
    db.prepare('DELETE FROM settings WHERE key=?').run(key);
    return { deleted: true };
  });

  app.get('/api/export', async (request) => {
    const sessionId = request.body?.sessionId;
    const session = sessionId ? db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId) : null;
    if (sessionId && !session) throw Object.assign(new Error('Session not found.'), { code: 'NOT_FOUND', statusCode: 404 });
    const sessions = session ? [session] : db.prepare('SELECT * FROM sessions').all();
    const exportJob = job => ({
      id: job.id,
      status: job.status,
      createdAt: job.created_at,
      startedAt: job.started_at,
      finishedAt: job.finished_at,
      cancelledAt: job.cancelled_at,
      budgetLimit: jsonValue(job.budget_limit, '{}'),
      usageSummary: jsonValue(job.usage_summary_json, '{}'),
      errorSummary: job.error_summary,
      stages: db.prepare('SELECT * FROM stages WHERE job_id=?').all(job.id),
      candidates: db.prepare('SELECT * FROM candidates WHERE job_id=?').all(job.id),
      sources: db.prepare('SELECT * FROM sources WHERE job_id=?').all(job.id),
      researchQueries: db.prepare('SELECT * FROM research_queries WHERE job_id=?').all(job.id),
      researchGaps: db.prepare('SELECT * FROM research_gaps WHERE job_id=?').all(job.id),
      factCheckRuns: db.prepare('SELECT * FROM fact_check_runs WHERE job_id=?').all(job.id),
      contradictions: db.prepare('SELECT * FROM claim_contradictions WHERE job_id=?').all(job.id),
      unresolvedClaims: db.prepare('SELECT * FROM unresolved_claims WHERE job_id=?').all(job.id),
      debateRounds: db.prepare('SELECT * FROM debate_rounds WHERE job_id=?').all(job.id),
      evaluatorRuns: db.prepare('SELECT * FROM evaluator_runs WHERE job_id=?').all(job.id),
      claims: db.prepare('SELECT * FROM claims WHERE job_id=?').all(job.id),
      experiments: db.prepare('SELECT * FROM experiments WHERE job_id=?').all(job.id),
      evaluations: db.prepare('SELECT * FROM evaluations WHERE job_id=?').all(job.id),
      decisions: db.prepare('SELECT * FROM decisions WHERE job_id=?').all(job.id),
      usage: db.prepare('SELECT * FROM usage WHERE job_id=?').all(job.id),
      explorationRuns: db.prepare('SELECT * FROM exploration_runs WHERE job_id=?').all(job.id),
      relationships: db.prepare('SELECT * FROM candidate_relationships WHERE job_id=?').all(job.id),
      requirementCoverage: db.prepare('SELECT * FROM requirement_coverage WHERE job_id=?').all(job.id),
      jobEvents: db.prepare('SELECT id, event_type, payload_json, created_at FROM job_events WHERE job_id=?').all(job.id),
      toolRuns: db.prepare('SELECT * FROM tool_runs WHERE job_id=?').all(job.id),
      approvals: db.prepare('SELECT * FROM approvals WHERE job_id=?').all(job.id)
    });
    const payload = {
      format: 'council-session-export',
      version: 1,
      exportedAt: now(),
      sessions: sessions.map(row => ({
        id: row.id,
        title: row.title,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        status: row.status,
        taskBlueprint: jsonValue(row.task_blueprint_json, '{}'),
        finalOutput: row.final_output,
        settings: jsonValue(row.settings_json, '{}'),
        jobs: db.prepare('SELECT * FROM jobs WHERE session_id=?').all(row.id).map(exportJob)
      }))
    };
    return payload;
  });

  app.get('/api/export/html', async (request, reply) => {
    const sessionId = request.query?.sessionId;
    const session = sessionId ? db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId) : null;
    if (sessionId && !session) throw Object.assign(new Error('Session not found.'), { code: 'NOT_FOUND', statusCode: 404 });
    const sessions = session ? [session] : db.prepare('SELECT * FROM sessions').all();
    let html = '<!doctype html><meta charset="utf-8"><title>Council Export</title><style>body{font-family:system-ui;margin:2rem;max-width:800px}pre{background:#f4f4f4;padding:1rem;overflow:auto}code{background:#f4f4f4;padding:.2rem.4rem}.session{border-bottom:1px solid #ddd;padding:1rem 0}</style>';
    for (const s of sessions) {
      html += `<div class="session"><h2>${s.title}</h2><p><small>${s.status} · ${s.created_at}</small></p><div>${s.final_output ? s.final_output.replace(/\n/g, '<br>') : 'No output'}</div></div>`;
    }
    return reply.type('text/html').send(html);
  });

  app.get('/api/export/markdown', async (request, reply) => {
    const sessionId = request.query?.sessionId;
    const session = sessionId ? db.prepare('SELECT * FROM sessions WHERE id=?').get(sessionId) : null;
    if (sessionId && !session) throw Object.assign(new Error('Session not found.'), { code: 'NOT_FOUND', statusCode: 404 });
    const sessions = session ? [session] : db.prepare('SELECT * FROM sessions').all();
    let md = '# Council Session Export\n\n';
    for (const s of sessions) {
      md += `## ${s.title}\n\n**Status:** ${s.status}  \n**Created:** ${s.created_at}  \n**Updated:** ${s.updated_at}\n\n${s.final_output || 'No output'}\n\n---\n\n`;
    }
    return reply.type('text/markdown').send(md);
  });

  app.post('/api/import', async (request, reply) => {
    const payload = request.body;
    if (payload?.format !== 'council-session-export' || payload.version !== 1 || !Array.isArray(payload.sessions)) {
      return reply.code(400).send({ error: { code: 'INVALID_IMPORT', message: 'Unsupported or malformed Council archive.' } });
    }
    let imported = 0;
    const nowStr = now();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const session of payload.sessions.slice(0, 100)) {
        if (!session.id || !session.title) continue;
        db.prepare(`
          INSERT INTO sessions(id, title, created_at, updated_at, status, task_blueprint_json, final_output, settings_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING
        `).run(
          session.id, session.title, session.createdAt || nowStr, session.updatedAt || nowStr,
          session.status || 'completed', JSON.stringify(session.taskBlueprint || {}),
          session.finalOutput ?? null, JSON.stringify(session.settings || {})
        );
        for (const job of Array.isArray(session.jobs) ? session.jobs.slice(0, 100) : []) {
          if (!job.id) continue;
          db.prepare(`
            INSERT INTO jobs(id, session_id, status, created_at, started_at, finished_at, cancelled_at,
              budget_limit, usage_summary_json, error_summary)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING
          `).run(
            job.id, session.id, job.status || 'failed', job.createdAt || nowStr,
            job.startedAt || null, job.finishedAt || null, job.cancelledAt || null,
            JSON.stringify(job.budgetLimit || {}), JSON.stringify(job.usageSummary || {}),
            job.errorSummary || null
          );
          const tables = [
            ['stages', 'stages', '(id, job_id, parent_stage_id, stage_type, status, assigned_role, provider_id, model_id, input_json, output_json, started_at, finished_at, error_json)',
              ['id', 'job_id', 'parent_stage_id', 'stage_type', 'status', 'assigned_role', 'provider_id', 'model_id', 'input_json', 'output_json', 'started_at', 'finished_at', 'error_json']],
            ['candidates', 'candidates', '(id, job_id, parent_candidate_id, approach_family_id, title, approach, method, exploration_lens, originating_role, assumptions_json, advantages_json, weaknesses_json, risks_json, evidence_refs_json, tests_needed_json, novelty_assessment_json, evaluation_summary_json, status, created_at)',
              ['id', 'job_id', 'parent_candidate_id', 'approach_family_id', 'title', 'approach', 'method', 'exploration_lens', 'originating_role', 'assumptions_json', 'advantages_json', 'weaknesses_json', 'risks_json', 'evidence_refs_json', 'tests_needed_json', 'novelty_assessment_json', 'evaluation_summary_json', 'status', 'created_at']],
            ['sources', 'sources', '(id, job_id, url, title, publisher, published_at, retrieved_at, excerpt, source_type, quality_notes, relevance_score, independence_group, source_hash, provider_id, query_id, retrieved_via, memory_only)',
              ['id', 'job_id', 'url', 'title', 'publisher', 'published_at', 'retrieved_at', 'excerpt', 'source_type', 'quality_notes', 'relevance_score', 'independence_group', 'source_hash', 'provider_id', 'query_id', 'retrieved_via', 'memory_only']],
            ['research_queries', 'researchQueries', '(id, job_id, question_id, query, provider_id, status, result_source_ids_json, error_summary, created_at, finished_at)',
              ['id', 'job_id', 'question_id', 'query', 'provider_id', 'status', 'result_source_ids_json', 'error_summary', 'created_at', 'finished_at']],
            ['research_gaps', 'researchGaps', '(id, job_id, question_id, question, status, reason, provider_ids_json, created_at, resolved_at)',
              ['id', 'job_id', 'question_id', 'question', 'status', 'reason', 'provider_ids_json', 'created_at', 'resolved_at']],
            ['fact_check_runs', 'factCheckRuns', '(id, job_id, stage_id, status, source_count, independent_source_count, date_checks_json, version_checks_json, contradiction_count, unresolved_count, created_at)',
              ['id', 'job_id', 'stage_id', 'status', 'source_count', 'independent_source_count', 'date_checks_json', 'version_checks_json', 'contradiction_count', 'unresolved_count', 'created_at']],
            ['claim_contradictions', 'contradictions', '(id, job_id, claim_id, conflicting_claim_id, source_ids_json, explanation, status, created_at)',
              ['id', 'job_id', 'claim_id', 'conflicting_claim_id', 'source_ids_json', 'explanation', 'status', 'created_at']],
            ['unresolved_claims', 'unresolvedClaims', '(id, job_id, claim_id, question, reason, status, additional_query_json, created_at, resolved_at)',
              ['id', 'job_id', 'claim_id', 'question', 'reason', 'status', 'additional_query_json', 'created_at', 'resolved_at']],
            ['debate_rounds', 'debateRounds', '(id, job_id, round_number, challenger_provider_id, defender_provider_id, challenge_json, defense_json, rebuttal_json, minority_report_json, unresolved_json, meaningful_objection_count, stopping_reason, status, created_at, finished_at)',
              ['id', 'job_id', 'round_number', 'challenger_provider_id', 'defender_provider_id', 'challenge_json', 'defense_json', 'rebuttal_json', 'minority_report_json', 'unresolved_json', 'meaningful_objection_count', 'stopping_reason', 'status', 'created_at', 'finished_at']],
            ['evaluator_runs', 'evaluatorRuns', '(id, job_id, evaluator_provider_id, evaluator_model_id, rubric_json, candidate_order_json, scores_json, disagreement_json, minority_report_json, acceptance_threshold, selection_reason, status, created_at, finished_at)',
              ['id', 'job_id', 'evaluator_provider_id', 'evaluator_model_id', 'rubric_json', 'candidate_order_json', 'scores_json', 'disagreement_json', 'minority_report_json', 'acceptance_threshold', 'selection_reason', 'status', 'created_at', 'finished_at']],
            ['claims', 'claims', '(id, job_id, candidate_id, claim_text, verification_status, confidence_rationale, evidence_refs_json, date_context, version_context, source_independence, confidence_score)',
              ['id', 'job_id', 'candidate_id', 'claim_text', 'verification_status', 'confidence_rationale', 'evidence_refs_json', 'date_context', 'version_context', 'source_independence', 'confidence_score']],
            ['experiments', 'experiments', '(id, job_id, candidate_id, hypothesis, method, inputs_json, expected_result, actual_result, status, logs_ref, created_at, finished_at)',
              ['id', 'job_id', 'candidate_id', 'hypothesis', 'method', 'inputs_json', 'expected_result', 'actual_result', 'status', 'logs_ref', 'created_at', 'finished_at']],
            ['evaluations', 'evaluations', '(id, job_id, candidate_id, evaluator_id, rubric_json, score_json, reasoning_summary, created_at)',
              ['id', 'job_id', 'candidate_id', 'evaluator_id', 'rubric_json', 'score_json', 'reasoning_summary', 'created_at']],
            ['decisions', 'decisions', '(id, job_id, decision, reason, evidence_refs_json, alternatives_json, uncertainties_json, created_at)',
              ['id', 'job_id', 'decision', 'reason', 'evidence_refs_json', 'alternatives_json', 'uncertainties_json', 'created_at']],
            ['usage', 'usage', '(id, job_id, stage_id, provider_id, model_id, input_tokens, output_tokens, cached_tokens, actual_cost, estimated_cost, cost_currency, recorded_at)',
              ['id', 'job_id', 'stage_id', 'provider_id', 'model_id', 'input_tokens', 'output_tokens', 'cached_tokens', 'actual_cost', 'estimated_cost', 'cost_currency', 'recorded_at']],
            ['exploration_runs', 'explorationRuns', '(id, job_id, exploration_lens, approach_family_id, assigned_role, instructions_summary, result_candidate_ids_json, status, created_at, finished_at)',
              ['id', 'job_id', 'exploration_lens', 'approach_family_id', 'assigned_role', 'instructions_summary', 'result_candidate_ids_json', 'status', 'created_at', 'finished_at']],
            ['candidate_relationships', 'relationships', '(id, job_id, source_candidate_id, target_candidate_id, relationship_type, explanation, created_at)',
              ['id', 'job_id', 'source_candidate_id', 'target_candidate_id', 'relationship_type', 'explanation', 'created_at']],
            ['requirement_coverage', 'requirementCoverage', '(id, job_id, requirement_id, requirement_text, coverage_status, supporting_candidate_ids_json, evidence_refs_json, test_refs_json, gap_or_note)',
              ['id', 'job_id', 'requirement_id', 'requirement_text', 'coverage_status', 'supporting_candidate_ids_json', 'evidence_refs_json', 'test_refs_json', 'gap_or_note']],
            ['job_events', 'jobEvents', '(id, job_id, event_type, payload_json, created_at)',
              ['id', 'job_id', 'event_type', 'payload_json', 'created_at']],
            ['tool_runs', 'toolRuns', '(id, job_id, stage_id, tool_name, permission_scope, input_summary_json, output_ref, status, started_at, finished_at, error_summary)',
              ['id', 'job_id', 'stage_id', 'tool_name', 'permission_scope', 'input_summary_json', 'output_ref', 'status', 'started_at', 'finished_at', 'error_summary']],
            ['approvals', 'approvals', '(id, job_id, stage_id, action_summary, requested_permissions_json, status, requested_at, expires_at, decided_at)',
              ['id', 'job_id', 'stage_id', 'action_summary', 'requested_permissions_json', 'status', 'requested_at', 'expires_at', 'decided_at']]
          ];
          for (const [table, property, columns, fields] of tables) {
            const rows = job[property] || [];
            for (const row of rows) {
              const values = fields.map(field => field === 'job_id' ? job.id : row[field] ?? null);
              const placeholders = fields.map(() => '?').join(', ');
              db.prepare(`INSERT INTO ${table}${columns} VALUES (${placeholders}) ON CONFLICT(id) DO NOTHING`)
                .run(...values);
            }
          }
        }
        imported += 1;
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { imported };
  });

  app.addHook('onClose', async () => db.close());
}

createApp();
registerRoutes(app);

module.exports = app;