const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../../backend/storage/database');
const {
  normalizeDebate,
  saveDebateRound,
  debateStoppingReason
} = require('../../backend/intelligence/debate-engine');
const {
  createTaskRubric,
  normalizeEvaluation,
  calculateWeightedScore,
  evaluateDisagreement,
  selectWinningCandidate,
  saveEvaluatorRun
} = require('../../backend/intelligence/evaluation-engine');

test('debate normalization preserves minority and unresolved objections', () => {
  const normalized = normalizeDebate({
    challenge: [{
      candidate_id: 'A',
      objection: 'The approach does not handle offline mode.',
      severity: 'high',
      evidence: 'The task requires offline operation.'
    }],
    defense: [{
      candidate_id: 'A',
      response: 'A local cache can support offline mode.',
      evidence: 'The cache is part of the proposed architecture.'
    }],
    rebuttal: [],
    minority_report: [{
      candidate_id: 'B',
      reason: 'Candidate B has stronger evidence.',
      evidence: 'The source supports B.'
    }],
    unresolved: [{
      candidate_id: 'A',
      objection: 'Offline behavior is not fully tested.',
      reason: 'No test was performed.'
    }],
    meaningful_objections: 1
  });
  assert.equal(normalized.challenge.length, 1);
  assert.equal(normalized.minority_report.length, 1);
  assert.equal(normalized.unresolved.length, 1);
});

test('debate stopping rules stop on no new objection or round limit', () => {
  assert.equal(
    debateStoppingReason([{ meaningful_objections: 0 }], 3),
    'No meaningful new objection appeared.'
  );
  assert.equal(
    debateStoppingReason([
      { meaningful_objections: 1 },
      { meaningful_objections: 1 },
      { meaningful_objections: 1 }
    ], 3),
    'Maximum debate rounds reached.'
  );
});

test('task rubrics change with task type and risk', () => {
  const software = createTaskRubric({
    task_type: 'software',
    risk_level: 'high'
  });
  const invention = createTaskRubric({
    task_type: 'invention',
    risk_level: 'medium'
  });
  assert.ok(software.correctness > software.innovation);
  assert.ok(invention.innovation > software.innovation);
});

test('weighted evaluation and disagreement preserve minority candidates', () => {
  const rubric = { correctness: 0.6, feasibility: 0.4 };
  const normalized = normalizeEvaluation({
    rubric,
    scores: [{
      candidate_id: 'A',
      scores: { correctness: 9, feasibility: 8 },
      weighted_score: 0,
      rationale: 'Strong evidence',
      uncertainty: 'Low',
      evidence_status: 'verified'
    }, {
      candidate_id: 'B',
      scores: { correctness: 7, feasibility: 9 },
      weighted_score: 0,
      rationale: 'Minority evidence',
      uncertainty: 'Medium',
      evidence_status: 'partially_verified'
    }],
    winner_id: 'A',
    minority_notes: ['B has stronger feasibility evidence.'],
    disagreement: {
      level: 'low',
      reason: 'Scores are close.',
      candidate_ids: ['A', 'B']
    },
    acceptance_threshold: 7
  });
  normalized.scores = normalized.scores.map(score => ({
    ...score,
    weighted_score: calculateWeightedScore(score, rubric)
  }));
  const disagreement = evaluateDisagreement(normalized.scores);
  assert.equal(normalized.scores[0].weighted_score, 8.6);
  assert.equal(normalized.scores[1].weighted_score, 7.8);
  assert.ok(disagreement.candidate_ids.includes('A'));
  assert.ok(normalized.minority_notes.length > 0);

  const selection = selectWinningCandidate(normalized.scores, 7);
  assert.equal(selection.winnerId, 'A');
});

test('debate rounds and evaluator runs persist as audit records', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-debate-'));
  const db = openDatabase(dir);
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sessions(id, title, created_at, updated_at, status, settings_json)
      VALUES (?, ?, ?, ?, 'queued', '{}')
    `).run('session-1', 'Debate test', now, now);
    db.prepare(`
      INSERT INTO jobs(id, session_id, status, created_at, budget_limit, usage_summary_json)
      VALUES (?, ?, 'queued', ?, '{}', '{}')
    `).run('job-1', 'session-1', now);
    saveDebateRound(db, 'job-1', 1, {
      challengerProviderId: 'p1',
      defenderProviderId: 'p2',
      debate: {
        challenge: [],
        defense: [],
        rebuttal: [],
        minority_report: [],
        unresolved: [],
        meaningful_objections: 0
      },
      stoppingReason: 'No meaningful new objection appeared.',
      status: 'succeeded'
    });
    saveEvaluatorRun(db, 'job-1', {
      providerId: 'p2',
      modelId: 'model-b',
      rubric: { correctness: 1 },
      candidateOrder: ['A', 'B'],
      scores: [],
      disagreement: { level: 'none', reason: 'No disagreement.', candidate_ids: [] },
      minorityNotes: [],
      acceptanceThreshold: 7,
      status: 'succeeded'
    });
    assert.equal(db.prepare('SELECT count(*) AS count FROM debate_rounds').get().count, 1);
    assert.equal(db.prepare('SELECT count(*) AS count FROM evaluator_runs').get().count, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
