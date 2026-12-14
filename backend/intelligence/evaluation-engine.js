const crypto = require('node:crypto');

function createTaskRubric(blueprint) {
  const taskType = String(blueprint?.task_type || '').toLowerCase();
  const risk = blueprint?.risk_level || 'medium';
  if (taskType.includes('code') || taskType.includes('software') || taskType.includes('engineering')) {
    return {
      correctness: 0.35,
      completeness: 0.25,
      feasibility: 0.2,
      safety: risk === 'high' || risk === 'critical' ? 0.15 : 0.1,
      innovation: risk === 'high' || risk === 'critical' ? 0.05 : 0.1
    };
  }
  if (taskType.includes('invent') || taskType.includes('design') || taskType.includes('creative')) {
    return {
      effectiveness: 0.3,
      innovation: 0.25,
      feasibility: 0.2,
      completeness: 0.15,
      safety: 0.1
    };
  }
  return {
    correctness: 0.35,
    completeness: 0.25,
    feasibility: 0.2,
    effectiveness: 0.1,
    safety: risk === 'high' || risk === 'critical' ? 0.1 : 0.05
  };
}

function normalizeEvaluation(value) {
  if (!value || typeof value !== 'object') return null;
  const scores = Array.isArray(value.scores) ? value.scores : [];
  if (!scores.length) return null;
  const rubric = value.rubric && typeof value.rubric === 'object'
    ? value.rubric
    : {};
  const normalizedScores = scores.map(score => ({
    candidate_id: String(score.candidate_id || ''),
    scores: Object.fromEntries(
      Object.entries(score.scores || score).filter(([key, amount]) =>
        !['candidate_id', 'weighted_score', 'rationale', 'uncertainty', 'evidence_status'].includes(key) &&
        Number.isFinite(Number(amount))
      ).map(([key, amount]) => [key, Number(amount)])
    ),
    weighted_score: Number.isFinite(Number(score.weighted_score))
      ? Number(score.weighted_score)
      : 0,
    rationale: String(score.rationale || '').trim(),
    uncertainty: String(score.uncertainty || '').trim(),
    evidence_status: ['verified', 'partially_verified', 'unverified'].includes(score.evidence_status)
      ? score.evidence_status
      : 'unverified'
  })).filter(score => score.candidate_id);
  if (!normalizedScores.length) return null;
  return {
    rubric,
    scores: normalizedScores,
    winner_id: value.winner_id || null,
    minority_notes: Array.isArray(value.minority_notes)
      ? value.minority_notes.map(String)
      : [],
    disagreement: {
      level: ['none', 'low', 'medium', 'high'].includes(value.disagreement?.level)
        ? value.disagreement.level
        : 'medium',
      reason: String(value.disagreement?.reason || '').trim(),
      candidate_ids: Array.isArray(value.disagreement?.candidate_ids)
        ? value.disagreement.candidate_ids.map(String)
        : []
    },
    acceptance_threshold:
      Number.isFinite(Number(value.acceptance_threshold))
        ? Number(value.acceptance_threshold)
        : 7
  };
}

function calculateWeightedScore(score, rubric) {
  let total = 0;
  let weight = 0;
  for (const [criterion, weightValue] of Object.entries(rubric)) {
    if (Number.isFinite(Number(score.scores?.[criterion]))) {
      total += Number(score.scores[criterion]) * Number(weightValue);
      weight += Number(weightValue);
    }
  }
  return weight ? Number((total / weight).toFixed(2)) : 0;
}

function evaluateDisagreement(scores) {
  const weighted = scores.map(score => score.weighted_score);
  if (weighted.length < 2) {
    return { level: 'none', reason: 'Fewer than two candidates were scored.', candidate_ids: [] };
  }

  const spread = Math.max(...weighted) - Math.min(...weighted);
  const level = spread >= 3 ? 'high' : spread >= 1.5 ? 'medium' : spread >= 0.5 ? 'low' : 'none';
  return {
    level,
    reason: `Weighted score spread is ${spread.toFixed(2)}.`,
    candidate_ids: scores
      .filter(score => score.weighted_score >= Math.max(...weighted) - 0.5)
      .map(score => score.candidate_id)
  };
}

function selectWinningCandidate(scores, acceptanceThreshold) {
  const evidenceRank = { verified: 3, partially_verified: 2, unverified: 1 };
  const eligible = scores
    .filter(score =>
      score.weighted_score >= acceptanceThreshold &&
      score.evidence_status !== 'unverified'
    )
    .sort((left, right) =>
      (evidenceRank[right.evidence_status] || 0) -
      (evidenceRank[left.evidence_status] || 0) ||
      right.weighted_score - left.weighted_score
    );
  return {
    winnerId: eligible[0]?.candidate_id || null,
    accepted: eligible,
    reason: eligible.length
      ? 'The highest-supported candidate met the acceptance threshold.'
      : 'No candidate met the evidence-aware acceptance threshold.'
  };
}

function saveEvaluatorRun(db, jobId, data) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO evaluator_runs(
      id, job_id, evaluator_provider_id, evaluator_model_id, rubric_json,
      candidate_order_json, scores_json, disagreement_json,
      minority_report_json, acceptance_threshold, selection_reason,
      independent, limitation, status, created_at, finished_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, data.providerId || null, data.modelId || null,
    JSON.stringify(data.rubric), JSON.stringify(data.candidateOrder),
    JSON.stringify(data.scores), JSON.stringify(data.disagreement),
    JSON.stringify(data.minorityNotes || []),
    data.acceptanceThreshold, data.selectionReason || null,
    data.independent ? 1 : 0, data.limitation || null,
    data.status || 'succeeded',
    new Date().toISOString(), new Date().toISOString()
  );
  return id;
}

module.exports = {
  createTaskRubric,
  normalizeEvaluation,
  calculateWeightedScore,
  evaluateDisagreement,
  selectWinningCandidate,
  saveEvaluatorRun
};
