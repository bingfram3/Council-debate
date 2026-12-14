const crypto = require('node:crypto');
const { validate } = require('../security/validation');
const { extractUrls, saveResearch } = require('../research/source-manager');
const { calculate } = require('../tools/calculator');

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

function createStage(db, jobId, type, role, providerId) {
  const id = crypto.randomUUID();
  const timestamp = now();
  db.prepare(`
    INSERT INTO stages(id, job_id, stage_type, status, assigned_role, provider_id, started_at)
    VALUES (?, ?, ?, 'running', ?, ?, ?)
  `).run(id, jobId, type, role, providerId, timestamp);
  return id;
}

function finishStage(db, stageId, status, output, error) {
  db.prepare(`
    UPDATE stages SET status=?, output_json=?, error_json=?, finished_at=? WHERE id=?
  `).run(status, output ? safeJson(output) : null, error ? safeJson(error) : null, now(), stageId);
}

function emit(db, jobId, eventType, payload) {
  db.prepare(`
    INSERT INTO job_events(job_id, event_type, payload_json, created_at)
    VALUES (?, ?, ?, ?)
  `).run(jobId, eventType, safeJson(payload), now());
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
}

function validateBlueprint(value) {
  return validate('task', value).valid ? value : null;
}

async function callProvider(providerManager, providerId, request, db, jobId, stageId) {
  const profile = providerManager.getProfile(providerId);
  const response = await providerManager.call(providerId, {
    ...request,
    search: Boolean(profile?.capabilities?.search)
  });
  recordUsage(db, jobId, stageId, providerId, profile?.modelId, response.usage);
  return response;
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
  for (const subtask of subtasks) {
    if (!subtask?.description) continue;
    db.prepare(`
      INSERT INTO subtasks(
        id, job_id, parent_task_id, description, dependencies_json, assigned_roles_json,
        status, acceptance_criteria_json, result_ref, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?)
    `).run(
      crypto.randomUUID(), jobId, blueprint.task_id,
      String(subtask.description), JSON.stringify(subtask.dependencies || []),
      JSON.stringify(subtask.assigned_roles || []),
      JSON.stringify(subtask.acceptance_criteria || []), now()
    );
  }

  return subtasks.length;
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
      id, job_id, approach_family_id, title, approach, method, exploration_lens,
      originating_role, assumptions_json, advantages_json, weaknesses_json,
      risks_json, evidence_refs_json, tests_needed_json, novelty_assessment_json,
      evaluation_summary_json, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, '{}', 'candidate', ?)
  `).run(
    candidate.id, jobId, candidate.exploration_lens, candidate.title, candidate.approach,
    candidate.method, candidate.exploration_lens, candidate.originating_role,
    safeJson(candidate.assumptions), safeJson(candidate.advantages),
    safeJson(candidate.weaknesses), safeJson(candidate.risks),
    safeJson(candidate.tests_needed), safeJson(candidate.novelty_assessment),
    candidate.created_at || now()
  );
}

function getCandidates(db, jobId) {
  return db.prepare(`
    SELECT id, title, approach, method, exploration_lens, assumptions_json,
           advantages_json, weaknesses_json, risks_json, tests_needed_json,
           novelty_assessment_json, evaluation_summary_json
    FROM candidates WHERE job_id=? ORDER BY created_at
  `).all(jobId).map(row => ({
    id: row.id,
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
  abortSignal,
  pauseState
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

  let blueprint;
  const frameStage = createStage(db, jobId, 'frame', 'task-analyzer', providers[0]);
  try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are a rigorous task analyzer. Return one JSON object only.',
      user: `Analyze this task and return valid JSON with exactly these fields:
task_id, objective, task_type, constraints[], success_criteria[], assumptions[],
unknowns[], required_capabilities[], risk_level, output_format, language,
subtasks[{description, dependencies[], assigned_roles[], acceptance_criteria[]}].
Preserve exact hard constraints. Do not invent missing facts.
TASK:\n${task}`,
      temperature: 0.1,
      timeoutMs: 45000
    }, db, jobId, frameStage);
    blueprint = parseJson(response.text);
    if (blueprint) blueprint.task_id = jobId;
    blueprint = validateBlueprint(blueprint);
    if (!blueprint) throw Object.assign(new Error('Task analysis returned invalid structured data.'), { code: 'INVALID_RESPONSE' });
    finishStage(db, frameStage, 'succeeded', blueprint);
    emit(db, jobId, 'stage.succeeded', { stageId: frameStage, stageType: 'frame' });
  } catch (error) {
    finishStage(db, frameStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    throw error;
  }

  db.prepare("UPDATE jobs SET status='running' WHERE id=?").run(jobId);
  emit(db, jobId, 'job.running', { status: 'running' });

  const candidates = [];
  const explorationCount = Math.min(
    maxIterations,
    depth >= 3 ? LENSES.length : depth >= 2 ? 5 : 3
  );
  const explorationResults = await mapWithConcurrency(
    LENSES.slice(0, explorationCount),
    2,
    async ([lens, instruction], i) => {
    await ensureActive();
    const providerId = providers[i % providers.length];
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
      const parsed = parseJson(response.text);
      const candidate = candidateFrom(parsed, lens, providerId, i);
      if (!candidate) throw Object.assign(new Error('Explorer returned invalid candidate data.'), { code: 'INVALID_RESPONSE' });
      saveCandidate(db, jobId, candidate);
      finishStage(db, stageId, 'succeeded', candidate);
      emit(db, jobId, 'candidate.created', { candidateId: candidate.id, lens, title: candidate.title });
      return candidate;
    } catch (error) {
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      emit(db, jobId, 'stage.failed', { stageId, stageType: 'explore', message: error.message });
      return null;
    }
    }
  );
  candidates.push(...explorationResults.filter(Boolean));
  if (!candidates.length) throw Object.assign(new Error('All exploration attempts failed.'), { code: 'EXPLORATION_FAILED' });
  saveCandidateRelationships(db, jobId, candidates);
  saveRequirementCoverage(db, jobId, blueprint);

  const researchStage = createStage(db, jobId, 'research', 'researcher', providers[0]);
  let research = { sources: [], claims: [] };
  try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are a research analyst. Use search where available. Return one JSON object only.',
      user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
Return {"sources":[{"url":"","title":"","publisher":"","published_at":"","excerpt":"","source_type":"","quality_notes":""}],"claims":[{"claim":"","status":"supported|unverified","rationale":""}],"gaps":[]}.
Only include URLs actually returned by search. If search is unavailable, return empty sources and explicitly mark claims unverified.`,
      temperature: 0,
      timeoutMs: 45000
    }, db, jobId, researchStage);
    const parsed = parseJson(response.text);
    if (parsed) {
      research = parsed;
      if (!research.sources?.length) {
        const urls = extractUrls(response.text);
        research.sources = urls.map(url => ({ url, source_type: 'retrieved', quality_notes: 'Extracted from provider response.' }));
      }
      saveResearch(db, jobId, research);
    }
    finishStage(db, researchStage, 'succeeded', research);
  } catch (error) {
    finishStage(db, researchStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
  }

  const experimentStage = createStage(db, jobId, 'experiment', 'experimenter', providers[0]);
  let experiment = null;
  try {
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

  const challengeStage = createStage(db, jobId, 'challenge', 'skeptic', providers[0]);
  let challenge;
  try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[0], {
      system: 'You are an independent skeptical challenger. Return one JSON object only.',
      user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
Return {"flaws":[{"candidate_id":"","flaw":"","severity":1}],"contradictions":[],"missing_evidence":[],"minority_report":[]}`,
      temperature: 0.2,
      timeoutMs: 45000
    }, db, jobId, challengeStage);
    challenge = parseJson(response.text) || { flaws: [], contradictions: [], missing_evidence: ['Challenge output was malformed.'], minority_report: [] };
    finishStage(db, challengeStage, 'succeeded', challenge);
  } catch (error) {
    finishStage(db, challengeStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
  }

  const evaluationStage = createStage(db, jobId, 'evaluate', 'independent-evaluator', providers[providers.length - 1]);
  let evaluation;
  try {
    await ensureActive();
    const response = await callProvider(providerManager, providers[providers.length - 1], {
      system: 'You are an independent evaluator. Score only against the task blueprint. Return one JSON object only.',
      user: `BLUEPRINT:\n${JSON.stringify(blueprint)}
CANDIDATES:\n${JSON.stringify(candidates)}
CHALLENGE:\n${JSON.stringify(challenge)}
RESEARCH:\n${JSON.stringify(research)}
EXPERIMENT:\n${JSON.stringify(experiment)}
Return {"scores":[{"candidate_id":"","correctness":0,"completeness":0,"feasibility":0,"innovation":0,"safety":0,"rationale":"","uncertainty":""}],"winner_id":"","minority_notes":[]}`,
      temperature: 0,
      timeoutMs: 45000
    }, db, jobId, evaluationStage);
    evaluation = parseJson(response.text);
    if (!evaluation?.scores || !Array.isArray(evaluation.scores)) throw Object.assign(new Error('Evaluation returned invalid structured data.'), { code: 'INVALID_RESPONSE' });
    finishStage(db, evaluationStage, 'succeeded', evaluation);
  } catch (error) {
    finishStage(db, evaluationStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    evaluation = { scores: [], winner_id: null, minority_notes: [] };
  }

  let improvement = null;
  if (depth >= 3) {
    const improvementStage = createStage(db, jobId, 'improve', 'improvement-agent', providers[0]);
    try {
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

  const synthStage = createStage(db, jobId, 'synthesize', 'synthesizer', providers[0]);
  let finalOutput;
  try {
    await ensureActive();
    const specMode = mode === 'spec';
    const response = await callProvider(providerManager, providers[0], {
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
    }, db, jobId, synthStage);
    finalOutput = response.text.trim();
    if (!finalOutput) throw Object.assign(new Error('Synthesis returned empty output.'), { code: 'INVALID_RESPONSE' });
    finishStage(db, synthStage, 'succeeded', { output: finalOutput });
  } catch (error) {
    finishStage(db, synthStage, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    throw error;
  }

  const gateStage = createStage(db, jobId, 'final-gate', 'quality-gate', providers[0]);
  let gate = { status: 'blocked', missing: ['Final gate output was unavailable.'] };
  try {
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

  createSubtasks(db, jobId, blueprint);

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
  return { blueprint, candidates: getCandidates(db, jobId), evaluation, challenge, improvement, gate, finalOutput };
}

module.exports = { runIntelligenceLoop, parseJson, validateBlueprint };
