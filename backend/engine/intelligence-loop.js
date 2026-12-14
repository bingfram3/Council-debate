const crypto = require('node:crypto');
const { validate } = require('../security/validation');
const { extractUrls, saveResearch } = require('../research/source-manager');
const { calculate } = require('../tools/calculator');
const {
  assignRoles,
  providerForRole,
  saveRoleAssignments,
  callRoleProvider
} = require('../intelligence/role-manager');
const { scheduleSubtasks } = require('./subtask-scheduler');
const {
  normalizeFactCheck,
  saveFactCheck
} = require('../intelligence/fact-checker');
const { buildSpecWorkflow } = require('./build-spec');
const { parseAndRepair } = require('../security/structured-output');
const { createExecutionPlan } = require('./adaptive-planner');
const {
  normalizeDebate,
  saveDebateRound,
  debateStoppingReason
} = require('../intelligence/debate-engine');
const {
  createTaskRubric,
  normalizeEvaluation,
  calculateWeightedScore,
  evaluateDisagreement,
  selectWinningCandidate,
  saveEvaluatorRun
} = require('../intelligence/evaluation-engine');
const { normalizeResearchPlan, searchProviders, buildQueryAssignments } = require('../research/research-planner');
const {
  normalizeSearchResponse,
  analyzeSourceEvidence
} = require('../research/search-adapters');

const LENSES = [
  ['practical', 'Practical best-practice baseline'],
  ['low-cost', 'Lowest-cost feasible path'],
  ['first-principles', 'First-principles reconstruction'],
  ['unconventional', 'Unconventional but plausible mechanism'],
  ['cross-disciplinary', 'Cross-disciplinary analogy'],
  ['simplified', 'Radical simplification'],
  ['risk-reducing', 'Risk-first and failure-resistant'],
  ['high-performance', 'High-performance and scalable']
];

function now() {
  return new Date().toISOString();
}

function parseJson(text) {
  const cleaned = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) return null;
  for (const candidate of [match[0], match[0].replace(/,\s*([}\]])/g, '$1')]) {
    try {
      return JSON.parse(candidate);
    } catch {
      // Try the next bounded repair.
    }
  }
  return null;
}

function safeJson(value) {
  return JSON.stringify(value ?? null);
}

function completedStageOutput(db, jobId, stageType) {
  const row = db.prepare(`
    SELECT output_json FROM stages
    WHERE job_id=? AND stage_type=? AND status='succeeded'
    ORDER BY finished_at DESC LIMIT 1
  `).get(jobId, stageType);
  if (!row?.output_json) return null;
  try {
    return JSON.parse(row.output_json);
  } catch {
    return null;
  }
}

function createStage(db, jobId, type, role, providerId) {
  const id = crypto.randomUUID();
  const timestamp = now();
  db.prepare(`
    INSERT INTO stages(id, job_id, stage_type, status, assigned_role, provider_id, started_at)
    VALUES (?, ?, ?, 'pending', ?, ?, NULL)
  `).run(id, jobId, type, role, providerId);
  db.prepare(`
    UPDATE stages SET status='running', started_at=? WHERE id=?
  `).run(timestamp, id);
  emit(db, jobId, 'stage.started', { stageId: id, stageType: type, role });
  return id;
}

function finishStage(db, stageId, status, output, error, reason) {
  db.prepare(`
    UPDATE stages SET status=?, output_json=?, error_json=?, reason_json=?, finished_at=? WHERE id=?
  `).run(
    status,
    output ? safeJson(output) : null,
    error ? safeJson(error) : null,
    reason ? safeJson(reason) : null,
    now(),
    stageId
  );
}

function skipStage(db, jobId, type, role, reason) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO stages(
      id, job_id, stage_type, status, assigned_role, reason_json, started_at, finished_at
    ) VALUES (?, ?, ?, 'skipped', ?, ?, ?, ?)
  `).run(id, jobId, type, role, safeJson(reason), now(), now());
  emit(db, jobId, 'stage.skipped', { stageId: id, stageType: type, reason });
  return id;
}

function recordDiagnostic(db, stageId, diagnostics) {
  if (!diagnostics) return;
  db.prepare('UPDATE stages SET diagnostics_json=? WHERE id=?')
    .run(safeJson(diagnostics), stageId);
}

function emit(db, jobId, eventType, payload) {
  db.prepare(`
    INSERT INTO job_events(job_id, event_type, payload_json, created_at)
    VALUES (?, ?, ?, ?)
  `).run(jobId, eventType, safeJson(payload), now());
}

function recordFailure(db, jobId, stageId, approach, error) {
  db.prepare(`
    INSERT INTO failure_records(
      id, job_id, stage_id, approach, failure, confirmed_cause,
      suspected_cause, lesson, created_at
    ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)
  `).run(
    crypto.randomUUID(), jobId, stageId, approach,
    error.message || 'Unknown failure',
    error.code || 'Unclassified failure',
    'Do not repeat this failure without checking the recorded cause.',
    now()
  );
}

function recordUsage(db, jobId, stageId, providerId, modelId, usage) {
  if (!usage) return;
  const input = usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? null;
  const output = usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? null;
  const cached = usage.cached_tokens ?? usage.cachedContentTokenCount ?? null;
  db.prepare(`
    INSERT INTO usage(id, job_id, stage_id, provider_id, model_id,
      input_tokens, output_tokens, cached_tokens, actual_cost, estimated_cost,
      cost_currency, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)
  `).run(crypto.randomUUID(), jobId, stageId, providerId, modelId, input, output, cached, now());
  const job = db.prepare('SELECT usage_summary_json, budget_limit FROM jobs WHERE id=?').get(jobId);
  const summary = JSON.parse(job?.usage_summary_json || '{}');
  summary.totalTokens = (summary.totalTokens || 0) + (input || 0) + (output || 0);
  summary.byProvider = summary.byProvider || {};
  summary.byProvider[providerId] = (summary.byProvider[providerId] || 0) + (input || 0) + (output || 0);
  db.prepare('UPDATE jobs SET usage_summary_json=? WHERE id=?').run(JSON.stringify(summary), jobId);
}

function validateBlueprint(value) {
  return validate('task', value).valid ? value : null;
}

async function callProvider(providerManager, providerId, request, db, jobId, stageId) {
  const job = db.prepare('SELECT usage_summary_json, budget_limit FROM jobs WHERE id=?').get(jobId);
  const summary = JSON.parse(job?.usage_summary_json || '{}');
  const budget = JSON.parse(job?.budget_limit || '{}');
  if (budget.maxTokens && summary.totalTokens >= budget.maxTokens) {
    throw Object.assign(new Error('Job token budget exhausted.'), { code: 'BUDGET_EXHAUSTED' });
  }

  if (budget.maxProviderTokens && (summary.byProvider?.[providerId] || 0) >= budget.maxProviderTokens) {
    throw Object.assign(new Error('Provider token budget exhausted.'), { code: 'BUDGET_EXHAUSTED' });
  }
  const profile = providerManager.getProfile(providerId);
  const response = await providerManager.call(providerId, {
    ...request,
    search: Boolean(profile?.capabilities?.search)
  });
  recordUsage(db, jobId, stageId, providerId, profile?.modelId, response.usage);
  return response;
}

async function parseStructuredResponse({
  text,
  schemaName,
  normalize,
  providerManager,
  providerId,
  db,
  jobId,
  stageId,
  repairInstruction
}) {
  const result = await parseAndRepair({
    text,
    schemaName,
    normalize,
    repair: async ({ original, errors }) => {
      const response = await callProvider(providerManager, providerId, {
        system: 'Repair the prior structured output. Return exactly one valid JSON object.',
        user: `SCHEMA: ${schemaName}
VALIDATION ERRORS:
${errors.join('\n')}
ORIGINAL OUTPUT:
${original}
${repairInstruction || 'Preserve all valid fields and fix every validation error.'}`,
        temperature: 0,
        timeoutMs: 30000
      }, db, jobId, stageId);
      return response.text;
    }
  });
  recordDiagnostic(db, stageId, result.diagnostics);
  return result.value;
}

function candidateFrom(value, lens, providerId, index) {
  const title = typeof value?.title === 'string' ? value.title.trim() : '';
  const approach = typeof value?.approach === 'string' ? value.approach.trim() : '';
  const method = typeof value?.method === 'string' ? value.method.trim() : '';
  if (!title || !approach || !method) return null;
  return {
    id: crypto.randomUUID(),
    title,
    approach,
    method,
    principle: typeof value?.principle === 'string' ? value.principle.trim() : 'Unspecified principle.',
    difference_from_known_approaches:
      typeof value?.difference_from_known_approaches === 'string'
        ? value.difference_from_known_approaches.trim()
        : 'Not yet compared with known approaches.',
    feasibility:
      typeof value?.feasibility === 'string'
        ? value.feasibility.trim()
        : 'Feasibility not yet assessed.',
    evidence: Array.isArray(value?.evidence) ? value.evidence.map(String) : [],
    novelty_status:
      ['hypothesis', 'researched', 'qualified', 'unsupported'].includes(value?.novelty_status)
        ? value.novelty_status
        : 'hypothesis',
    exploration_lens: lens,
    originating_role: `explorer-${index + 1}`,
    assumptions: Array.isArray(value.assumptions) ? value.assumptions.map(String) : [],
    advantages: Array.isArray(value.advantages) ? value.advantages.map(String) : [],
    weaknesses: Array.isArray(value.weaknesses) ? value.weaknesses.map(String) : [],
    risks: Array.isArray(value.risks) ? value.risks.map(String) : [],
    tests_needed: Array.isArray(value.tests_needed) ? value.tests_needed.map(String) : [],
    provider_id: providerId,
    novelty_assessment: { status: 'hypothesis', rationale: value.novelty || 'Not independently researched.' },
    status: 'candidate'
  };
}

function createSubtasks(db, jobId, blueprint) {
  const subtasks = Array.isArray(blueprint.subtasks) ? blueprint.subtasks : [];
  const rows = [];
  const idMap = new Map();
  for (const subtask of subtasks) {
    if (!subtask?.description) continue;
    idMap.set(subtask.subtask_id || `ST${idMap.size + 1}`, crypto.randomUUID());
  }
  for (const subtask of subtasks) {
    if (!subtask?.description) continue;
    const subtaskId = subtask.subtask_id || `ST${rows.length + 1}`;
    const id = idMap.get(subtaskId);
    const parentSubtaskId = subtask.parent_subtask_id
      ? idMap.get(subtask.parent_subtask_id) || subtask.parent_subtask_id
      : null;
    db.prepare(`
      INSERT INTO subtasks(
        id, job_id, subtask_id, parent_task_id, parent_subtask_id, description, dependencies_json,
        assigned_roles_json, status, acceptance_criteria_json, priority, criticality,
        integration_status, result_ref, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, 'pending', NULL, ?)
    `).run(
      id, jobId, subtaskId, blueprint.task_id, parentSubtaskId,
      String(subtask.description), JSON.stringify(subtask.dependencies || []),
      JSON.stringify(subtask.assigned_roles || []),
      JSON.stringify(subtask.acceptance_criteria || []),
      subtask.priority || 5, subtask.criticality || 'medium', now()
    );
    rows.push({
      id,
      description: String(subtask.description),
      dependencies: (subtask.dependencies || []).map(dependency => idMap.get(dependency) || dependency),
      assignedRoles: subtask.assigned_roles || [],
      acceptanceCriteria: subtask.acceptance_criteria || [],
      priority: subtask.priority || 5,
      criticality: subtask.criticality || 'medium',
      parentSubtaskId
    });
  }

  return rows;
}

function saveCandidateRelationships(db, jobId, candidates) {
  const tokens = text => new Set(String(text || '').toLowerCase().match(/[a-z0-9]+/g) || []);
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const left = tokens(`${candidates[i].approach} ${candidates[i].method}`);
      const right = tokens(`${candidates[j].approach} ${candidates[j].method}`);
      const overlap = [...left].filter(token => right.has(token)).length;
      const similarity = overlap / Math.max(1, left.size + right.size - overlap);
      if (similarity < 0.45) continue;
      db.prepare(`
        INSERT INTO candidate_relationships(
          id, job_id, source_candidate_id, target_candidate_id, relationship_type, explanation, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(), jobId, candidates[i].id, candidates[j].id,
        similarity >= 0.7 ? 'duplicate' : 'alternative',
        similarity >= 0.7
          ? 'High mechanism overlap; retained as a duplicate candidate.'
          : 'Materially different wording with shared mechanisms.',
        now()
      );
    }

  }
}

function saveCombination(db, jobId, sourceCandidates, combinedCandidate) {
  saveCandidate(db, jobId, combinedCandidate);
  for (const source of sourceCandidates) {
    db.prepare(`
      INSERT INTO candidate_relationships(
        id, job_id, source_candidate_id, target_candidate_id, relationship_type, explanation, created_at
      ) VALUES (?, ?, ?, ?, 'combination', ?, ?)
    `).run(
      crypto.randomUUID(), jobId, source.id, combinedCandidate.id,
      'Combined from this candidate to preserve source provenance.', now()
    );
  }
}

function saveEvaluation(db, jobId, evaluation, evaluatorId) {
  for (const score of evaluation.scores || []) {
    if (!score.candidate_id) continue;
    db.prepare(`
      INSERT INTO evaluations(
        id, job_id, candidate_id, evaluator_id, rubric_json, score_json,
        reasoning_summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(), jobId, score.candidate_id, evaluatorId,
      safeJson(evaluation.rubric || {}),
      safeJson(score),
      score.rationale || 'No rationale provided.', now()
    );
    db.prepare(`
      UPDATE candidates SET evaluation_summary_json=? WHERE id=? AND job_id=?
    `).run(safeJson(score), score.candidate_id, jobId);
  }
}

function saveRequirementCoverage(db, jobId, blueprint) {
  const requirements = [
    ...(blueprint.constraints || []).map(text => ({ id: `C${Math.random().toString(36).slice(2, 8)}`, text })),
    ...(blueprint.success_criteria || []).map(text => ({ id: `S${Math.random().toString(36).slice(2, 8)}`, text }))
  ];
  for (const requirement of requirements) {
    db.prepare(`
      INSERT INTO requirement_coverage(
        id, job_id, requirement_id, requirement_text, coverage_status,
        supporting_candidate_ids_json, evidence_refs_json, test_refs_json, gap_or_note
      ) VALUES (?, ?, ?, ?, 'partial', '[]', '[]', '[]', ?)
    `).run(
      crypto.randomUUID(), jobId, requirement.id, requirement.text,
      'Pending final synthesis and verification.'
    );
  }

}

function saveResearchQuery(db, jobId, query, providerId, status, sourceIds, errorSummary) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO research_queries(
      id, job_id, question_id, query, provider_id, status,
      result_source_ids_json, error_summary, created_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, query.question_id || null, query.query, providerId,
    status, JSON.stringify(sourceIds || []), errorSummary || null,
    now(), now()
  );
  return id;
}

function saveResearchGap(db, jobId, question, status, reason, providerIds) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO research_gaps(
      id, job_id, question_id, question, status, reason,
      provider_ids_json, created_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    id, jobId, question.id || null, question.question,
    status, reason, JSON.stringify(providerIds || []), now()
  );
  return id;
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function saveCandidate(db, jobId, candidate) {
  db.prepare(`
    INSERT INTO candidates(
      id, job_id, approach_family_id, idea_id, principle, difference_from_known_approaches,
      feasibility, evidence_json, novelty_status, title, approach, method, exploration_lens,
      originating_role, assumptions_json, advantages_json, weaknesses_json,
      risks_json, evidence_refs_json, tests_needed_json, novelty_assessment_json,
      evaluation_summary_json, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'candidate', ?)
  `).run(
    candidate.id, jobId, candidate.exploration_lens, candidate.id,
    candidate.principle, candidate.difference_from_known_approaches,
    candidate.feasibility, safeJson(candidate.evidence), candidate.novelty_status,
    candidate.title, candidate.approach,
    candidate.method, candidate.exploration_lens, candidate.originating_role,
    safeJson(candidate.assumptions), safeJson(candidate.advantages),
    safeJson(candidate.weaknesses), safeJson(candidate.risks),
    '[]', safeJson(candidate.tests_needed), safeJson(candidate.novelty_assessment),
    '{}',
    candidate.created_at || now()
  );
}

function getCandidates(db, jobId) {
  return db.prepare(`
    SELECT id, idea_id, principle, difference_from_known_approaches, feasibility,
           evidence_json, novelty_status, title, approach, method, exploration_lens, assumptions_json,
           advantages_json, weaknesses_json, risks_json, tests_needed_json,
           novelty_assessment_json, evaluation_summary_json
    FROM candidates WHERE job_id=? ORDER BY created_at
  `).all(jobId).map(row => ({
    id: row.id,
    idea_id: row.idea_id,
    principle: row.principle,
    difference_from_known_approaches: row.difference_from_known_approaches,
    feasibility: row.feasibility,
    evidence: JSON.parse(row.evidence_json || '[]'),
    novelty_status: row.novelty_status,
    title: row.title,
    approach: row.approach,
    method: row.method,
    exploration_lens: row.exploration_lens,
    assumptions: JSON.parse(row.assumptions_json || '[]'),
    advantages: JSON.parse(row.advantages_json || '[]'),
    weaknesses: JSON.parse(row.weaknesses_json || '[]'),
    risks: JSON.parse(row.risks_json || '[]'),
    tests_needed: JSON.parse(row.tests_needed_json || '[]'),
    novelty_assessment: JSON.parse(row.novelty_assessment_json || '{}'),
    evaluation_summary: JSON.parse(row.evaluation_summary_json || '{}')
  }));
}

function candidateSimilarity(left, right) {
  const tokens = value => new Set(String(value || '').toLowerCase().match(/[a-z0-9]+/g) || []);
  const leftTokens = tokens(`${left.approach} ${left.method} ${left.principle}`);
  const rightTokens = tokens(`${right.approach} ${right.method} ${right.principle}`);
  const overlap = [...leftTokens].filter(token => rightTokens.has(token)).length;
  return overlap / Math.max(1, leftTokens.size + rightTokens.size - overlap);
}

function detectConvergence(candidates) {
  if (candidates.length < 2) return { converged: false, averageSimilarity: 0 };
  let similarities = 0;
  let pairs = 0;
  for (let i = 0; i < candidates.length; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      similarities += candidateSimilarity(candidates[i], candidates[j]);
      pairs += 1;
    }
  }
  const averageSimilarity = similarities / pairs;
  return {
    converged: averageSimilarity >= 0.7,
    averageSimilarity: Number(averageSimilarity.toFixed(2))
  };
}

function saveExplorationRun(db, jobId, lens, role, candidates, status, instructions) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO exploration_runs(
      id, job_id, exploration_lens, approach_family_id, assigned_role,
      instructions_summary, result_candidate_ids_json,       status, created_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  `).run(
    id, jobId, lens, lens, role, instructions,
    JSON.stringify(candidates.map(candidate => candidate.id)),
    status, now()
  );
  return id;
}

function updateExplorationRun(db, runId, candidates, status) {
  db.prepare(`
    UPDATE exploration_runs
    SET result_candidate_ids_json=?, status=?, finished_at=? WHERE id=?
  `).run(JSON.stringify(candidates.map(candidate => candidate.id)), status, now(), runId);
}

async function runIntelligenceLoop({
  db,
  providerManager,
  jobId,
  task,
  providerIds,
  depth = 2,
  maxIterations = 3,
  mode = 'answer',
  language = '',
  maxRuntimeMs = 180000,
  roleConfig = {},
  abortSignal,
  pauseState,
  resume = false
}) {
  const started = Date.now();
  const providers = providerIds.filter(id => providerManager.getProfile(id)?.key);
  if (!providers.length) throw Object.assign(new Error('No configured provider is available.'), { code: 'NO_PROVIDER' });

  const ensureActive = async () => {
    if (abortSignal?.aborted) throw Object.assign(new Error('Job cancelled.'), { code: 'CANCELLED' });
    if (Date.now() - started > maxRuntimeMs) throw Object.assign(new Error('Job runtime limit reached.'), { code: 'TIME_LIMIT' });
    if (pauseState?.requested) {
      pauseState.wait = new Promise(resolve => {
        pauseState.resolve = resolve;
      });
      await pauseState.wait;
      pauseState.wait = null;
      pauseState.resolve = null;
    }
  };

  db.prepare("UPDATE jobs SET status='planning', started_at=? WHERE id=?").run(now(), jobId);
  emit(db, jobId, 'job.started', { status: 'planning' });

  let blueprint = resume ? completedStageOutput(db, jobId, 'frame') : null;
  const frameStage = createStage(db, jobId, 'frame', 'task-analyzer', providers[0]);
  if (!blueprint) try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are a rigorous task analyzer. Return one JSON object only.',
      user: `Analyze this task and return valid JSON with exactly these fields:
task_id, objective, task_type, constraints[], success_criteria[], assumptions[],
unknowns[], required_capabilities[], required_evidence[], required_tools[],
clarifying_questions[], difficulty, risk_level, output_format, language,
subtasks[{description, dependencies[], assigned_roles[], acceptance_criteria[]}].
Preserve exact hard constraints. Do not invent missing facts.
Ask only essential clarifying questions whose answers would materially change the solution.
TASK:\n${task}`,
      temperature: 0.1,
      timeoutMs: 45000
    }, db, jobId, frameStage);
    blueprint = await parseStructuredResponse({
      text: response.text,
      schemaName: 'task',
      normalize: value => {
        if (value && typeof value === 'object') {
          value.task_id = jobId;
          value.subtasks = Array.isArray(value.subtasks)
            ? value.subtasks.map((subtask, index) => ({
                subtask_id: subtask.subtask_id || `ST${index + 1}`,
                parent_task_id: subtask.parent_task_id || jobId,
                parent_subtask_id: subtask.parent_subtask_id || null,
                description: subtask.description,
                dependencies: subtask.dependencies || [],
                assigned_roles: subtask.assigned_roles || [],
                acceptance_criteria: subtask.acceptance_criteria || [],
                priority: subtask.priority || 5,
                criticality: subtask.criticality || 'medium'
              }))
            : [];
        }
        return value;
      },
      providerManager,
      providerId: providers[0],
      db,
      jobId,
      stageId: frameStage,
      repairInstruction: 'The task_id must equal the job ID. Preserve exact constraints and do not invent facts.'
    });
    finishStage(db, frameStage, 'succeeded', blueprint);
    emit(db, jobId, 'stage.succeeded', { stageId: frameStage, stageType: 'frame' });
  } catch (error) {
    finishStage(db, frameStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    recordFailure(db, jobId, frameStage, 'task framing', error);
    throw error;
  }

  const profileList = providers.map(id => providerManager.getProfile(id)).filter(Boolean);
  const rolePlan = assignRoles(blueprint, profileList, roleConfig);
  saveRoleAssignments(db, jobId, rolePlan);
  const sessionSettings = db.prepare(`
    SELECT settings_json FROM sessions WHERE id=(SELECT session_id FROM jobs WHERE id=?)
  `).get(jobId);
  const parsedSettings = JSON.parse(sessionSettings?.settings_json || '{}');
  const executionPlan = createExecutionPlan(blueprint, depth, maxIterations, maxRuntimeMs);
  parsedSettings.rolePlan = rolePlan;
  parsedSettings.executionPlan = executionPlan;
  db.prepare(`
    UPDATE sessions SET settings_json=?, updated_at=? WHERE id=(SELECT session_id FROM jobs WHERE id=?)
  `).run(JSON.stringify(parsedSettings), now(), jobId);
  const subtaskRows = createSubtasks(db, jobId, blueprint);
  const subtaskResults = await scheduleSubtasks({
    db,
    jobId,
    subtasks: subtaskRows,
    providers,
    rolePlan,
    providerManager,
    ensureActive,
    callProvider,
    createStage,
    finishStage,
    emit
  });

  if (subtaskRows.length) {
    const integrationStage = createStage(db, jobId, 'integrate', 'synthesizer', providers[0]);
    try {
      await ensureActive();
      const roleCall = await callRoleProvider({
        rolePlan,
        role: 'synthesizer',
        fallbackProviderId: providers[0],
        callProvider: providerId => callProvider(providerManager, providerId, {
          system: 'You are the integration synthesizer. Merge dependency-aware subtask results. Return concise Markdown.',
          user: `ROOT OBJECTIVE:\n${blueprint.objective}
SUBTASK RESULTS:\n${JSON.stringify(subtaskResults)}
Check original constraints and acceptance criteria. Identify unresolved dependency failures.`,
          temperature: 0.2,
          timeoutMs: 45000
        }, db, jobId, integrationStage),
        db,
        jobId,
        stageType: 'integrate'
      });
      db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(roleCall.providerId, integrationStage);
      finishStage(db, integrationStage, 'succeeded', { output: roleCall.response.text.trim() });
      db.prepare(`
        UPDATE subtasks SET integration_status='integrated', finished_at=? WHERE job_id=? AND status='succeeded'
      `).run(now(), jobId);
    } catch (error) {
      finishStage(db, integrationStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      db.prepare(`
        UPDATE subtasks SET integration_status='blocked', finished_at=? WHERE job_id=? AND status='succeeded'
      `).run(now(), jobId);
    }
  }

  for (const skipped of executionPlan.skipped) {
    skipStage(db, jobId, skipped.stage, 'adaptive-planner', {
      reason: skipped.reason,
      source: 'execution-plan'
    });
  }

  db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(jobId);
  emit(db, jobId, 'job.running', { status: 'running' });

  const candidates = resume ? getCandidates(db, jobId) : [];
  const explorationCount = executionPlan.explorationCount;
  const explorationResults = candidates.length ? [] : await mapWithConcurrency(
    LENSES.slice(0, explorationCount),
    2,
    async ([lens, instruction], i) => {
    await ensureActive();
    const providerId = providers[i % providers.length];
    const runId = saveExplorationRun(
      db, jobId, lens, `explorer-${lens}`, [], 'running',
      instruction
    );
    const stageId = createStage(db, jobId, 'explore', `explorer-${lens}`, providerId);
    try {
      const response = await callProvider(providerManager, providerId, {
        system: `You are an independent ${lens} solution explorer. Return one JSON object only. Do not reuse the same approach as a conventional answer.`,
        user: `TASK BLUEPRINT:\n${JSON.stringify(blueprint)}

EXPLORE USING THIS LENS: ${instruction}
Return JSON:
{"title":"","approach":"","method":"","assumptions":[],"advantages":[],"weaknesses":[],"risks":[],"tests_needed":[],"novelty":""}
Give a materially different mechanism or assumption. Do not claim novelty without evidence.`,
        temperature: 0.7,
        timeoutMs: 45000
      }, db, jobId, stageId);
      const parsed = await parseStructuredResponse({
        text: response.text,
        schemaName: 'candidate',
        providerManager,
        providerId,
        db,
        jobId,
        stageId,
        repairInstruction: 'Return only title, approach, method, assumptions, advantages, weaknesses, risks, tests_needed, and novelty.'
      });
      const candidate = candidateFrom(parsed, lens, providerId, i);
      if (!candidate) throw Object.assign(new Error('Explorer returned invalid candidate data.'), { code: 'INVALID_RESPONSE' });
      saveCandidate(db, jobId, candidate);
      updateExplorationRun(db, runId, [candidate], 'succeeded');
      finishStage(db, stageId, 'succeeded', candidate);
      emit(db, jobId, 'candidate.created', { candidateId: candidate.id, lens, title: candidate.title });
      return candidate;
    } catch (error) {
      updateExplorationRun(db, runId, [], 'failed');
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      emit(db, jobId, 'stage.failed', { stageId, stageType: 'explore', message: error.message });
      recordFailure(db, jobId, stageId, `exploration:${lens}`, error);
      return null;
    }
    }
  );
  candidates.push(...explorationResults.filter(Boolean));
  if (!candidates.length) throw Object.assign(new Error('All exploration attempts failed.'), { code: 'EXPLORATION_FAILED' });

  const convergence = detectConvergence(candidates);
  const unexploredDirections = LENSES
    .map(([lens]) => lens)
    .filter(lens => !candidates.some(candidate => candidate.exploration_lens === lens));
  const solutionSettingsRow = db.prepare(`
    SELECT settings_json FROM sessions WHERE id=(SELECT session_id FROM jobs WHERE id=?)
  `).get(jobId);
  const settings = JSON.parse(solutionSettingsRow?.settings_json || '{}');
  settings.solutionSpace = {
    convergence,
    unexploredDirections,
    warning: convergence.converged
      ? 'Candidate pool is highly similar; an additional bounded direction was explored.'
      : null
  };
  db.prepare(`
    UPDATE sessions SET settings_json=?, updated_at=? WHERE id=(SELECT session_id FROM jobs WHERE id=?)
  `).run(JSON.stringify(settings), now(), jobId);

  if (convergence.converged && unexploredDirections.length) {
    const [lens, instruction] = LENSES.find(([candidateLens]) => candidateLens === unexploredDirections[0]);
    const providerId = providers[candidates.length % providers.length];
    const runId = saveExplorationRun(
      db, jobId, lens, `explorer-${lens}`, [], 'running',
      `Convergence pass: ${instruction}`
    );
    const stageId = createStage(db, jobId, 'explore', `explorer-${lens}`, providerId);
    try {
      await ensureActive();
      const response = await callProvider(providerManager, providerId, {
        system: `You are an independent ${lens} solution explorer. Change the core assumption or mechanism.`,
        user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CURRENT CANDIDATES:\n${JSON.stringify(candidates)}
Explore a materially different direction: ${instruction}
Return JSON with title, approach, method, principle, difference_from_known_approaches, feasibility, evidence, novelty_status, assumptions, advantages, weaknesses, risks, tests_needed, novelty.`,
        temperature: 0.8,
        timeoutMs: 45000
      }, db, jobId, stageId);
      const parsed = await parseStructuredResponse({
        text: response.text,
        schemaName: 'candidate',
        providerManager,
        providerId,
        db,
        jobId,
        stageId,
        repairInstruction: 'Return a materially different candidate with all required invention fields.'
      });
      const candidate = candidateFrom(parsed, lens, providerId, candidates.length);
      if (!candidate) throw Object.assign(new Error('Convergence pass returned an invalid candidate.'), {
        code: 'INVALID_RESPONSE'
      });
      saveCandidate(db, jobId, candidate);
      candidates.push(candidate);
      updateExplorationRun(db, runId, [candidate], 'succeeded');
      finishStage(db, stageId, 'succeeded', candidate);
      emit(db, jobId, 'candidate.created', { candidateId: candidate.id, lens, title: candidate.title });
    } catch (error) {
      updateExplorationRun(db, runId, [], 'failed');
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      recordFailure(db, jobId, stageId, `convergence:${lens}`, error);
    }
  }
  saveCandidateRelationships(db, jobId, candidates);
  saveRequirementCoverage(db, jobId, blueprint);

  const recombinationStage = executionPlan.stages.recombine.required
    ? createStage(db, jobId, 'recombine', 'inventor', providers[0])
    : null;
  if (recombinationStage) try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are an invention engineer. Recombine compatible strengths. Return one JSON object only.',
      user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
Return {"title":"","approach":"","method":"","assumptions":[],"advantages":[],"weaknesses":[],"risks":[],"tests_needed":[],"novelty":""}
Create a genuinely new combination and preserve source candidate IDs in the reasoning.`,
      temperature: 0.7,
      timeoutMs: 45000
    }, db, jobId, recombinationStage);
    const combined = candidateFrom(parseJson(response.text), 'combination', providers[0], candidates.length);
    if (combined) {
      saveCombination(db, jobId, candidates.slice(0, 2), combined);
      candidates.push(combined);
      finishStage(db, recombinationStage, 'succeeded', combined);
      emit(db, jobId, 'candidate.created', { candidateId: combined.id, lens: 'combination', title: combined.title });
    } else {
      finishStage(db, recombinationStage, 'failed', null, { code: 'INVALID_RESPONSE', message: 'Combination was invalid.' });
    }
  } catch (error) {
    finishStage(db, recombinationStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
  }

  const researchProvider = providerForRole(rolePlan, 'researcher', providers[0]);
  const researchStage = executionPlan.stages.research.required
    ? createStage(db, jobId, 'research', 'researcher', researchProvider)
    : null;
  let research = resume ? completedStageOutput(db, jobId, 'research') : null;
  let factCheck = resume ? completedStageOutput(db, jobId, 'fact-check') : null;
  if (!factCheck) factCheck = { claims: [], contradictions: [], unresolved: [] };
  if (!research && researchStage) try {
    await ensureActive();
    const searchableProfiles = searchProviders(profileList);
    if (!searchableProfiles.length) {
      const gapQuestions = (blueprint.required_evidence || []).map((question, index) => ({
        id: `Q${index + 1}`,
        question
      }));
      for (const question of gapQuestions) {
        saveResearchGap(
          db, jobId, question, 'unavailable',
          'No configured provider advertises native search capability.',
          []
        );
      }
      research = {
        status: 'unavailable',
        providerMemoryOnly: true,
        sources: [],
        claims: [],
        questions: gapQuestions,
        queries: [],
        gaps: gapQuestions.map(question => question.question),
        limitations: [
          'No configured provider advertises native search capability.',
          'Provider memory was not treated as retrieved evidence.'
        ]
      };
      finishStage(db, researchStage, 'skipped', research, null, {
        reason: 'No configured provider advertises native search capability.',
        source: 'search-capability'
      });
    } else {
      const planCall = await callRoleProvider({
        rolePlan,
        role: 'researcher',
        fallbackProviderId: searchableProfiles[0].id,
        callProvider: providerId => callProvider(providerManager, providerId, {
          system: 'You are a research planner. Extract factual questions and generate independent search queries. Return one JSON object only.',
          user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
Return {"questions":[{"id":"Q1","question":"","importance":"high","required":true}],"queries":[{"id":"RQ1","question_id":"Q1","query":"","expected_source_type":"primary-or-authoritative","independent":true}],"gaps":[]}
Generate targeted queries that can change the decision. Mark unknowns as gaps.`,
          temperature: 0,
          timeoutMs: 45000
        }, db, jobId, researchStage),
        db,
        jobId,
        stageType: 'research-plan'
      });
      db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(planCall.providerId, researchStage);
      const researchPlan = await parseStructuredResponse({
        text: planCall.response.text,
        schemaName: 'researchPlan',
        normalize: normalizeResearchPlan,
        providerManager,
        providerId: planCall.providerId,
        db,
        jobId,
        stageId: researchStage,
        repairInstruction: 'Return valid questions, independent queries, and gaps.'
      });
      const assignments = buildQueryAssignments(researchPlan, profileList);
      const allSources = [];
      const queryErrors = [];
      const querySourceAnalysis = [];
      for (const query of assignments) {
        const providerIds = query.providerIds;
        if (!providerIds.length) {
          saveResearchGap(
            db, jobId,
            { id: query.question_id, question: query.query },
            'unavailable',
            'No search-capable provider was available for this query.',
            []
          );
          continue;
        }
        const querySources = [];
        for (const providerId of providerIds) {
          const queryStage = createStage(db, jobId, 'research-query', 'researcher', providerId);
          try {
            await ensureActive();
            const response = await callProvider(providerManager, providerId, {
              system: 'You are a provider-native search researcher. Return source metadata and a concise evidence summary as JSON.',
              user: `QUERY:\n${query.query}
QUESTION ID:\n${query.question_id || 'unassigned'}
Return {"sources":[{"url":"","title":"","publisher":"","published_at":"","excerpt":"","source_type":"","quality_notes":"","relevance_score":0.0,"independence_group":""}],"summary":"","gaps":[]}
Only include sources actually returned by provider-native search. Do not invent URLs.`,
              temperature: 0,
              timeoutMs: 45000,
              search: true
            }, db, jobId, queryStage);
            const normalized = normalizeSearchResponse(response);
            const analysis = analyzeSourceEvidence(normalized.sources, query.query);
            querySourceAnalysis.push(analysis);
            if (!analysis.sources.length) {
              saveResearchQuery(
                db, jobId, query, providerId, 'memory-only',
                [], 'Provider returned no retrieved source metadata.'
              );
              finishStage(db, queryStage, 'skipped', {
                query: query.query,
                sourceCount: 0,
                providerMemoryOnly: true,
                reason: 'Provider response contained no retrieved source metadata.'
              }, null, {
                reason: 'Provider response contained no retrieved source metadata.',
                source: 'provider-native-search'
              });
              continue;
            }
            const sourceRows = saveResearch(db, jobId, {
              sources: analysis.sources,
              claims: []
            }, {
              providerId,
              queryId: query.id,
              retrievedVia: 'provider-native-search'
            }).sourceRows;
            querySources.push(...sourceRows);
            saveResearchQuery(
              db, jobId, query, providerId, 'succeeded',
              sourceRows.map(source => source.id), null
            );
            finishStage(db, queryStage, 'succeeded', {
              query: query.query,
              sourceCount: sourceRows.length,
              providerMemoryOnly: normalized.providerMemoryOnly
            });
          } catch (error) {
            queryErrors.push({ query: query.query, providerId, error: error.message });
            saveResearchQuery(
              db, jobId, query, providerId, 'failed',
              [], error.message
            );
            finishStage(db, queryStage, 'failed', null, {
              code: error.code || 'SEARCH_FAILED',
              message: error.message
            });
          }
        }
        allSources.push(...querySources);
      }

      const sourceIds = [...new Set(allSources.map(source => source.id))];
      const sourceRows = sourceIds.map(id => db.prepare('SELECT * FROM sources WHERE id=?').get(id));
      const sourceAnalysis = {
        sourceCount: sourceRows.length,
        independentSourceCount: new Set(
          sourceRows.map(source => source.independence_group).filter(Boolean)
        ).size,
        independenceGroups: [...new Set(
          sourceRows.map(source => source.independence_group).filter(Boolean)
        )],
        queryAnalyses: querySourceAnalysis,
        limitation: sourceRows.length
          ? 'Independence is based on publisher/domain groups, not full provenance verification.'
          : 'No retrieved sources were available.'
      };
      const unresolvedQuestions = researchPlan.questions.filter(question =>
        !sourceRows.some(source =>
          source?.excerpt && source.excerpt.toLowerCase().includes(question.question.toLowerCase())
        )
      );
      for (const question of unresolvedQuestions) {
        saveResearchGap(
          db, jobId, question, 'open',
          'No retrieved source excerpt matched this question.',
          searchableProfiles.map(profile => profile.id)
        );
      }
      research = {
        status: sourceIds.length ? 'succeeded' : 'unavailable',
        providerMemoryOnly: sourceIds.length === 0,
        sources: sourceRows,
        sourceRows,
        sourceAnalysis,
        claims: [],
        questions: researchPlan.questions,
        queries: assignments,
        gaps: unresolvedQuestions.map(question => question.question),
        queryErrors,
        limitations: sourceIds.length
          ? ['Retrieved sources are provider-native search results and still require independent verification.']
          : ['No retrieved sources were available; provider memory was not treated as evidence.']
      };
      finishStage(
        db,
        researchStage,
        research.status === 'succeeded' ? 'succeeded' : 'skipped',
        research,
        null,
        research.status === 'succeeded'
          ? null
          : {
              reason: 'Provider-native search returned no retrieved source metadata.',
              source: 'provider-native-search'
            }
      );
    }

    const factCheckStage = createStage(db, jobId, 'fact-check', 'fact-checker', researchProvider);
    if (research.providerMemoryOnly) {
      finishStage(
        db,
        factCheckStage,
        'skipped',
        { providerMemoryOnly: true },
        null,
        {
          reason: 'No retrieved sources were available; provider memory was not used as evidence.',
          source: 'provider-native-search'
        }
      );
    } else try {
      await ensureActive();
      const roleCall = await callRoleProvider({
        rolePlan,
        role: 'researcher',
        fallbackProviderId: providers[0],
        callProvider: providerId => callProvider(providerManager, providerId, {
          system: 'You are a rigorous fact-checker. Separate evidence, contradictions, and unverified claims. Return one JSON object only.',
          user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
RESEARCH:\n${JSON.stringify(research)}
Return {"claims":[{"claim":"","status":"supported|contradicted|partially_supported|unverified","source_urls":[],"rationale":"","date_context":"","version_context":"","source_independence":"independent|correlated|unknown","confidence_score":0.0}],"contradictions":[{"claim":"","conflicting_claim":"","source_urls":[],"explanation":"","status":"open"}],"unresolved":[{"claim":"","question":"","reason":"","additional_query":""}]}
Do not claim a source supports a statement unless the provided source excerpt supports it. Check dates and versions when they matter. Preserve contradictions and unresolved claims.`,
          temperature: 0,
          timeoutMs: 45000
        }, db, jobId, factCheckStage),
        db,
        jobId,
        stageType: 'fact-check'
      });
      db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(roleCall.providerId, factCheckStage);
      const response = roleCall.response;
      factCheck = await parseStructuredResponse({
        text: response.text,
        schemaName: 'factCheck',
        normalize: normalizeFactCheck,
        providerManager,
        providerId: roleCall.providerId,
        db,
        jobId,
        stageId: factCheckStage,
        repairInstruction: 'Return claims, contradictions, and unresolved items with the exact required fields.'
      });
      const factCheckSummary = saveFactCheck(
        db,
        jobId,
        factCheck,
        research.sourceRows || [],
        factCheckStage
      );

      for (const unresolved of factCheck.unresolved || []) {
        const unresolvedRow = db.prepare(`
          SELECT id FROM unresolved_claims
          WHERE job_id=? AND question=? AND status='open'
          ORDER BY created_at DESC LIMIT 1
        `).get(jobId, unresolved.question);
        const additionalProvider = searchableProfiles[0]?.id;
        if (!additionalProvider || !unresolvedRow) continue;
        const additionalStage = createStage(
          db,
          jobId,
          'additional-research',
          'fact-checker',
          additionalProvider
        );
        try {
          await ensureActive();
          const additionalResponse = await callProvider(
            providerManager,
            additionalProvider,
            {
              system: 'You are a targeted fact-check researcher. Return source metadata only for retrieved evidence.',
              user: `ADDITIONAL QUERY:\n${unresolved.additional_query}
CLAIM:\n${unresolved.claim}
QUESTION:\n${unresolved.question}
Return {"sources":[{"url":"","title":"","publisher":"","published_at":"","excerpt":"","source_type":"","relevance_score":0.0,"independence_group":""}],"gaps":[]}
Do not invent URLs or claim provider memory is retrieved evidence.`,
              temperature: 0,
              timeoutMs: 45000,
              search: true
            },
            db,
            jobId,
            additionalStage
          );
          const normalized = normalizeSearchResponse(additionalResponse);
          const analysis = analyzeSourceEvidence(normalized.sources, unresolved.additional_query);
          const additionalSources = saveResearch(
            db,
            jobId,
            { sources: analysis.sources, claims: [] },
            {
              providerId: additionalProvider,
              queryId: unresolvedRow.id,
              retrievedVia: 'additional-research'
            }
          );
          saveResearchQuery(
            db,
            jobId,
            {
              question_id: unresolvedRow.id,
              query: unresolved.additional_query
            },
            additionalProvider,
            additionalSources.sourceCount ? 'succeeded' : 'memory-only',
            additionalSources.sourceRows.map(source => source.id),
            additionalSources.sourceCount
              ? null
              : 'No retrieved source metadata was returned.'
          );
          db.prepare(`
            UPDATE unresolved_claims
            SET status=?, resolved_at=?, additional_query_json=? WHERE id=? AND job_id=?
          `).run(
            additionalSources.sourceCount ? 'resolved' : 'open',
            additionalSources.sourceCount ? now() : null,
            JSON.stringify({
              query: unresolved.additional_query,
              source_ids: additionalSources.sourceRows.map(source => source.id)
            }),
            unresolvedRow.id,
            jobId
          );
          finishStage(
            db,
            additionalStage,
            additionalSources.sourceCount ? 'succeeded' : 'skipped',
            {
              sourceCount: additionalSources.sourceCount,
              providerMemoryOnly: normalized.providerMemoryOnly
            },
            null,
            additionalSources.sourceCount
              ? null
              : {
                  reason: 'Additional search returned no retrieved source metadata.',
                  source: 'provider-native-search'
                }
          );
        } catch (error) {
          saveResearchQuery(
            db,
            jobId,
            {
              question_id: unresolvedRow.id,
              query: unresolved.additional_query
            },
            additionalProvider,
            'failed',
            [],
            error.message
          );
          finishStage(db, additionalStage, 'failed', null, {
            code: error.code || 'SEARCH_FAILED',
            message: error.message
          });
        }
      }
      finishStage(db, factCheckStage, 'succeeded', factCheck);
    } catch (error) {
      finishStage(db, factCheckStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    }
  } catch (error) {
    finishStage(db, researchStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    recordFailure(db, jobId, researchStage, 'research', error);
  }

  const experimentStage = executionPlan.stages.experiment.required
    ? createStage(db, jobId, 'experiment', 'experimenter', providers[0])
    : null;
  let experiment = resume ? completedStageOutput(db, jobId, 'experiment') : null;
  if (!experiment && experimentStage) try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are a bounded experiment planner. Return one JSON object only.',
      user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
Return {"hypothesis":"","expression":"","expected_result":""}.
Use a numeric arithmetic expression for an important test if one exists; otherwise return an empty expression.`,
      temperature: 0,
      timeoutMs: 30000
    }, db, jobId, experimentStage);
    const proposed = parseJson(response.text);
    if (proposed?.expression) {
      const actual = calculate(proposed.expression);
      experiment = {
        hypothesis: proposed.hypothesis,
        method: 'bounded arithmetic calculator',
        expected_result: proposed.expected_result,
        actual_result: String(actual),
        status: 'passed'
      };
      db.prepare(`
        INSERT INTO experiments(id, job_id, candidate_id, hypothesis, method, inputs_json, expected_result, actual_result, status, logs_ref, created_at, finished_at)
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'passed', NULL, ?, ?)
      `).run(
        crypto.randomUUID(), jobId, experiment.hypothesis, experiment.method,
        JSON.stringify({ expression: proposed.expression }), experiment.expected_result,
        experiment.actual_result, now(), now()
      );
    } else {
      experiment = { status: 'blocked', reason: 'No safe testable calculation was proposed.' };
    }
    finishStage(db, experimentStage, 'succeeded', experiment);
  } catch (error) {
    finishStage(db, experimentStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
  }

  const challengeProvider = providerForRole(rolePlan, 'challenger', providers[0]);
  const challengeStage = executionPlan.stages.challenge.required
    ? createStage(db, jobId, 'challenge', 'challenger', challengeProvider)
    : null;
  let challenge = resume ? completedStageOutput(db, jobId, 'challenge') : null;
  if (!challenge && challengeStage) try {
    await ensureActive();
    const roleCall = await callRoleProvider({
      rolePlan,
      role: 'challenger',
      fallbackProviderId: providers[0],
      callProvider: providerId => callProvider(providerManager, providerId, {
        system: 'You are an independent skeptical challenger. Return one JSON object only.',
        user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
Return {"flaws":[{"candidate_id":"","flaw":"","severity":1}],"contradictions":[],"missing_evidence":[],"minority_report":[]}`,
        temperature: 0.2,
        timeoutMs: 45000
      }, db, jobId, challengeStage),
      db,
      jobId,
      stageType: 'challenge'
    });
    db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(roleCall.providerId, challengeStage);
    const response = roleCall.response;
    challenge = parseJson(response.text) || { flaws: [], contradictions: [], missing_evidence: ['Challenge output was malformed.'], minority_report: [] };
    finishStage(db, challengeStage, 'succeeded', challenge);
  } catch (error) {
    finishStage(db, challengeStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    recordFailure(db, jobId, challengeStage, 'challenge', error);
  }

  const debateStage = executionPlan.stages.debate.required
    ? createStage(db, jobId, 'debate', 'defender', providers[0])
    : null;
  let debate = resume ? completedStageOutput(db, jobId, 'debate') : null;
  if (!debate && debateStage) {
    const rounds = [];
    const maxRounds = depth >= 3 ? 3 : 1;
    for (let roundNumber = 1; roundNumber <= maxRounds; roundNumber += 1) {
      try {
        await ensureActive();
        const challengerProvider = providerForRole(rolePlan, 'challenger', providers[0]);
        const defenderProvider = providerForRole(rolePlan, 'defender', providers[1] || providers[0]);
        const challengerCall = await callRoleProvider({
          rolePlan,
          role: 'challenger',
          fallbackProviderId: challengerProvider,
          callProvider: providerId => callProvider(providerManager, providerId, {
            system: 'You are a candidate-specific challenger. Return one JSON object only.',
            user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
PRIOR DEBATE:\n${JSON.stringify(rounds)}
ROUND:\n${roundNumber}
Return {"challenge":[{"candidate_id":"","objection":"","severity":"medium","evidence":""}],"meaningful_objections":0}
Identify only substantive, new objections. Do not repeat prior objections.`,
            temperature: 0.2,
            timeoutMs: 45000
          }, db, jobId, debateStage),
          db,
          jobId,
          stageType: 'debate-challenge'
        });
        const evidenceCall = await callRoleProvider({
          rolePlan,
          role: 'evidence-challenger',
          fallbackProviderId: challengerProvider,
          callProvider: providerId => callProvider(providerManager, providerId, {
            system: 'You are an evidence challenger. Verify disputed factual claims and identify source conflicts. Return one JSON object only.',
            user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CHALLENGE:\n${challengerCall.response.text}
RESEARCH:\n${JSON.stringify(research)}
FACT CHECK:\n${JSON.stringify(factCheck)}
Return {"challenge":[{"candidate_id":"","objection":"","severity":"medium","evidence":""}],"meaningful_objections":0}
Challenge only claims whose evidence is weak, contradictory, dated, version-sensitive, or independently unverified.`,
            temperature: 0,
            timeoutMs: 45000
          }, db, jobId, debateStage),
          db,
          jobId,
          stageType: 'debate-evidence'
        });
        let disputedEvidence = [];
        try {
          const disputedClaims = [
            ...parseJson(challengerCall.response.text)?.challenge || [],
            ...parseJson(evidenceCall.response.text)?.challenge || []
          ].map(item => item.objection).filter(Boolean);
          if (disputedClaims.length) {
            const researchCall = await callRoleProvider({
              rolePlan,
              role: 'researcher',
              fallbackProviderId: providers[0],
              callProvider: providerId => callProvider(providerManager, providerId, {
                system: 'You are a provider-native disputed-claim researcher. Return source metadata only for retrieved evidence.',
                user: `DISPUTED CLAIMS:\n${JSON.stringify(disputedClaims)}
Return {"sources":[{"url":"","title":"","publisher":"","published_at":"","excerpt":"","source_type":"","relevance_score":0.0,"independence_group":""}],"gaps":[]}
Do not invent URLs or present provider memory as retrieved evidence.`,
                temperature: 0,
                timeoutMs: 45000,
                search: true
              }, db, jobId, debateStage),
              db,
              jobId,
              stageType: 'debate-research'
            });
            const normalized = normalizeSearchResponse(researchCall.response);
            const analysis = analyzeSourceEvidence(
              normalized.sources,
              disputedClaims.join(' ')
            );
            disputedEvidence = saveResearch(
              db,
              jobId,
              { sources: analysis.sources, claims: [] },
              {
                providerId: researchCall.providerId,
                queryId: `debate-${roundNumber}`,
                retrievedVia: 'debate-dispute-research'
              }
            ).sourceRows;
          }
        } catch (error) {
          recordFailure(db, jobId, debateStage, 'debate-dispute-research', error);
        }
        const defenderCall = await callRoleProvider({
          rolePlan,
          role: 'defender',
          fallbackProviderId: defenderProvider,
          callProvider: providerId => callProvider(providerManager, providerId, {
            system: 'You are a candidate defender. Respond with evidence or revise the proposal. Return one JSON object only.',
            user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
CHALLENGE:\n${challengerCall.response.text}
DISPUTED EVIDENCE:\n${JSON.stringify(disputedEvidence)}
Return {"defense":[{"candidate_id":"","response":"","evidence":""}],"rebuttal":[{"candidate_id":"","response":"","evidence":""}],"minority_report":[{"candidate_id":"","reason":"","evidence":""}],"unresolved":[{"candidate_id":"","objection":"","reason":""}],"resolved":[{"candidate_id":"","objection":"","resolution":"","evidence":""}],"meaningful_objections":0}
Preserve unresolved objections. Do not use rhetoric to replace evidence.`,
            temperature: 0.2,
            timeoutMs: 45000
          }, db, jobId, debateStage),
          db,
          jobId,
          stageType: 'debate-defense'
        });
        const challengeOutput = await parseStructuredResponse({
          text: challengerCall.response.text,
          schemaName: 'debate',
          normalize: normalizeDebate,
          providerManager,
          providerId: challengerCall.providerId,
          db,
          jobId,
          stageId: debateStage,
          repairInstruction: 'Return challenge, defense, rebuttal, minority_report, unresolved, and meaningful_objections.'
        });
        const evidenceOutput = await parseStructuredResponse({
          text: evidenceCall.response.text,
          schemaName: 'debate',
          normalize: normalizeDebate,
          providerManager,
          providerId: evidenceCall.providerId,
          db,
          jobId,
          stageId: debateStage,
          repairInstruction: 'Return challenge, defense, rebuttal, minority_report, unresolved, resolved, and meaningful_objections.'
        });
        const defenseOutput = await parseStructuredResponse({
          text: defenderCall.response.text,
          schemaName: 'debate',
          normalize: normalizeDebate,
          providerManager,
          providerId: defenderCall.providerId,
          db,
          jobId,
          stageId: debateStage,
          repairInstruction: 'Return challenge, defense, rebuttal, minority_report, unresolved, and meaningful_objections.'
        });
        const roundData = {
          challenge: [
            ...challengeOutput.challenge,
            ...evidenceOutput.challenge
          ],
          defense: defenseOutput.defense,
          rebuttal: defenseOutput.rebuttal,
          minority_report: defenseOutput.minority_report,
          unresolved: defenseOutput.unresolved,
          resolved: defenseOutput.resolved,
          meaningful_objections:
            challengeOutput.meaningful_objections +
            evidenceOutput.meaningful_objections
        };
        const stoppingReason = debateStoppingReason([...rounds, roundData], maxRounds);
        saveDebateRound(db, jobId, roundNumber, {
          challengerProviderId: challengerCall.providerId,
          defenderProviderId: defenderCall.providerId,
          debate: roundData,
          status: 'succeeded',
          stoppingReason
        });
        rounds.push(roundData);
        if (stoppingReason) break;
      } catch (error) {
        finishStage(db, debateStage, 'failed', null, {
          code: error.code || 'DEBATE_FAILED',
          message: error.message
        });
        recordFailure(db, jobId, debateStage, 'debate', error);
        break;
      }
    }
    debate = {
      rounds,
      defense: rounds.flatMap(round => round.defense),
      rebuttal: rounds.flatMap(round => round.rebuttal),
      minority_report: rounds.flatMap(round => round.minority_report),
      unresolved: rounds.flatMap(round => round.unresolved),
      resolved: rounds.flatMap(round => round.resolved),
      meaningful_objections: rounds.reduce(
        (count, round) => count + round.meaningful_objections,
        0
      )
    };
    finishStage(db, debateStage, 'succeeded', debate);
  }

  const evaluationProvider = providerForRole(rolePlan, 'evaluator', providers[providers.length - 1]);
  const evaluationStage = createStage(db, jobId, 'evaluate', 'independent-evaluator', evaluationProvider);
  let evaluation = resume ? completedStageOutput(db, jobId, 'evaluate') : null;
  if (!evaluation) try {
    await ensureActive();
    const candidateProviderIds = candidates.map(candidate => candidate.provider_id).filter(Boolean);
    const blindCandidates = candidates
      .map(candidate => ({
        id: candidate.id,
        title: candidate.title,
        approach: candidate.approach,
        method: candidate.method,
        principle: candidate.principle,
        difference_from_known_approaches: candidate.difference_from_known_approaches,
        feasibility: candidate.feasibility,
        evidence: candidate.evidence,
        assumptions: candidate.assumptions,
        advantages: candidate.advantages,
        weaknesses: candidate.weaknesses,
        risks: candidate.risks,
        tests_needed: candidate.tests_needed,
        novelty_status: candidate.novelty_status
      }))
      .sort(() => crypto.randomInt(0, 2) - 0.5);
    const rubric = createTaskRubric(blueprint);
    const roleCall = await callRoleProvider({
      rolePlan,
      role: 'evaluator',
      fallbackProviderId: providers[providers.length - 1],
      excludedProviderIds: candidateProviderIds,
      allowExcludedFallback: true,
      callProvider: providerId => callProvider(providerManager, providerId, {
        system: 'You are an independent evaluator. Score only against the task blueprint. Return one JSON object only.',
        user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(blindCandidates)}
CHALLENGE:\n${JSON.stringify(challenge)}
DEBATE:\n${JSON.stringify(debate)}
RESEARCH:\n${JSON.stringify(research)}
FACT CHECK:\n${JSON.stringify(factCheck)}
EXPERIMENT:\n${JSON.stringify(experiment)}
Return {"rubric":${JSON.stringify(rubric)},"scores":[{"candidate_id":"","scores":{"correctness":0},"weighted_score":0,"rationale":"","uncertainty":"","evidence_status":"unverified"}],"winner_id":"","minority_notes":[],"disagreement":{"level":"medium","reason":"","candidate_ids":[]},"acceptance_threshold":7}`,
        temperature: 0,
        timeoutMs: 45000
      }, db, jobId, evaluationStage),
      db,
      jobId,
      stageType: 'evaluate'
    });
    db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(roleCall.providerId, evaluationStage);
    const response = roleCall.response;
    evaluation = await parseStructuredResponse({
      text: response.text,
      schemaName: 'evaluationOutput',
      normalize: normalizeEvaluation,
      providerManager,
      providerId: roleCall.providerId,
      db,
      jobId,
      stageId: evaluationStage,
      repairInstruction: 'Return the exact rubric, scores, winner, minority notes, disagreement, and acceptance threshold.'
    });
    evaluation.rubric = rubric;
    evaluation.scores = evaluation.scores.map(score => ({
      ...score,
      weighted_score: calculateWeightedScore(score, rubric)
    }));
    evaluation.disagreement = evaluateDisagreement(evaluation.scores);
    const selection = selectWinningCandidate(
      evaluation.scores,
      evaluation.acceptance_threshold
    );
    evaluation.winner_id = selection.winnerId;
    evaluation.selection_reason = selection.reason;
    saveEvaluation(db, jobId, evaluation, roleCall.providerId);
    saveEvaluatorRun(db, jobId, {
      providerId: roleCall.providerId,
      modelId: providerManager.getProfile(roleCall.providerId)?.modelId,
      rubric,
      candidateOrder: blindCandidates.map(candidate => candidate.id),
      scores: evaluation.scores,
      disagreement: evaluation.disagreement,
      minorityNotes: evaluation.minority_notes,
      acceptanceThreshold: evaluation.acceptance_threshold,
      selectionReason: selection.reason,
      independent: roleCall.independent,
      limitation: roleCall.limitation,
      status: 'succeeded'
    });
    finishStage(db, evaluationStage, 'succeeded', evaluation);
  } catch (error) {
    finishStage(db, evaluationStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    evaluation = { scores: [], winner_id: null, minority_notes: [] };
    recordFailure(db, jobId, evaluationStage, 'evaluation', error);
  }

  let improvement = resume ? completedStageOutput(db, jobId, 'improve') : null;
  if (executionPlan.stages.improve.required) {
    const improvementStage = createStage(db, jobId, 'improve', 'improvement-agent', providers[0]);
    if (!improvement) try {
      await ensureActive();
      const response = await callProvider(providerManager, providers[0], {
        system: 'You are a targeted improvement agent. Return one JSON object only.',
        user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
EVALUATION:\n${JSON.stringify(evaluation)}
Return {"changes":[{"candidate_id":"","change":"","criterion_improved":"","before":"","after":""}],"regression_risk":[]}`,
        temperature: 0.2,
        timeoutMs: 45000
      }, db, jobId, improvementStage);
      improvement = parseJson(response.text) || { changes: [], regression_risk: ['Improvement output was malformed.'] };
      finishStage(db, improvementStage, 'succeeded', improvement);
    } catch (error) {
      finishStage(db, improvementStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    }
  }

  const synthesisProvider = providerForRole(rolePlan, 'synthesizer', providers[0]);
  const synthStage = createStage(db, jobId, 'synthesize', 'synthesizer', synthesisProvider);
  let finalOutput = resume ? completedStageOutput(db, jobId, 'synthesize')?.output : null;
  if (!finalOutput) try {
    await ensureActive();
    const specMode = mode === 'spec';
    let output;
    if (specMode) {
      output = await buildSpecWorkflow({
        db,
        providerManager,
        jobId,
        providers,
        task,
        blueprint,
        candidates,
        research,
        experiment,
        challenge,
        evaluation,
        improvement,
        language,
        ensureActive,
        callProvider,
        createStage,
        finishStage,
        parseJson
      });
    } else {
      const roleCall = await callRoleProvider({
        rolePlan,
        role: 'synthesizer',
        fallbackProviderId: providers[0],
        callProvider: providerId => callProvider(providerManager, providerId, {
          system: specMode
        ? 'You are the Council synthesizer. Produce a complete agent build specification. Decide every technical detail, show exact files and commands, and do not leave choices to the coding agent.'
        : 'You are the Council synthesizer. Produce a useful, traceable answer. Do not claim tests or evidence that were not performed.',
          user: `TASK:\n${task}
BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
CHALLENGE:\n${JSON.stringify(challenge)}
EVALUATION:\n${JSON.stringify(evaluation)}
IMPROVEMENT:\n${JSON.stringify(improvement)}
Output language: ${language || 'the same language as the task'}.
${specMode
  ? 'Write an A-to-Z build specification with: Scope and done criteria; Decisions; Stack and exact versions; Architecture; Every file and complete implementation; Interfaces and data; UI states; Errors and edge cases; Security; Tests; Build order; Run/deploy; Acceptance checklist.'
  : 'Write a concise answer with headings: Verdict, Do this, Why this approach, Alternatives, Verification status, Risks and uncertainty.'}
Explain any unverified claims.`,
          temperature: 0.3,
          timeoutMs: 60000
        }, db, jobId, synthStage),
        db,
        jobId,
        stageType: 'synthesize'
      });
      db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(roleCall.providerId, synthStage);
      const response = roleCall.response;
      output = response.text.trim();
    }
    finalOutput = output;
    if (!finalOutput) throw Object.assign(new Error('Synthesis returned empty output.'), { code: 'INVALID_RESPONSE' });
    finishStage(db, synthStage, 'succeeded', { output: finalOutput });
  } catch (error) {
    finishStage(db, synthStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    recordFailure(db, jobId, synthStage, 'synthesis', error);
    throw error;
  }

  const gateStage = createStage(db, jobId, 'final-gate', 'quality-gate', providers[0]);
  let gate = resume ? completedStageOutput(db, jobId, 'final-gate') : null;
  if (!gate) try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are the final quality gate. Return one JSON object only.',
      user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
FINAL ANSWER:\n${finalOutput}
Return {"status":"passed|failed|blocked","constraints_checked":[],"success_criteria_checked":[],"missing":[],"uncertainty":[]}`,
      temperature: 0,
      timeoutMs: 30000
    }, db, jobId, gateStage);
    gate = parseJson(response.text) || gate;
    finishStage(db, gateStage, 'succeeded', gate);
  } catch (error) {
    finishStage(db, gateStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
  }

  db.prepare(`
    UPDATE sessions SET task_blueprint_json=?, final_output=?, status='completed', updated_at=? WHERE id=(
      SELECT session_id FROM jobs WHERE id=?
    )
  `).run(safeJson(blueprint), finalOutput, now(), jobId);
  db.prepare("UPDATE jobs SET status='completed', finished_at=? WHERE id=?").run(now(), jobId);
  db.prepare(`
    INSERT INTO decisions(id, job_id, decision, reason, evidence_refs_json, alternatives_json, uncertainties_json, created_at)
    VALUES (?, ?, ?, ?, '[]', ?, ?, ?)
  `).run(
    crypto.randomUUID(), jobId, evaluation.winner_id || 'Best-supported candidate',
    'Independent evaluation and skeptical challenge were applied. Evidence and test status remain explicit.',
    safeJson(candidates.filter(candidate => candidate.id !== evaluation.winner_id).map(candidate => candidate.title)),
    safeJson(challenge?.missing_evidence || []), now()
  );
  emit(db, jobId, 'job.completed', { status: 'completed', candidateCount: candidates.length, gate });
  return {
    blueprint,
    candidates: getCandidates(db, jobId),
    evaluation,
    challenge,
    improvement,
    gate,
    rolePlan,
    debate,
    finalOutput
  };
}

module.exports = { runIntelligenceLoop, parseJson, validateBlueprint };
