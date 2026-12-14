const crypto = require('node:crypto');

function checkConstraintCoverage(db, jobId, blueprint) {
  const constraints = blueprint?.constraints || [];
  const coverage = db.prepare('SELECT * FROM requirement_coverage WHERE job_id=?').all(jobId);
  
  const results = constraints.map((constraint, index) => {
    const reqId = `C${index + 1}`;
    const match = coverage.find(c => c.requirement_id === reqId || c.requirement_text === constraint);
    return {
      requirement_id: reqId,
      requirement_text: constraint,
      coverage_status: match?.coverage_status || 'unaddressed',
      supporting_candidates: match ? JSON.parse(match.supporting_candidate_ids_json || '[]') : [],
      evidence_refs: match ? JSON.parse(match.evidence_refs_json || '[]') : [],
      test_refs: match ? JSON.parse(match.test_refs_json || '[]') : [],
      gap_or_note: match?.gap_or_note || 'Not yet addressed in coverage tracking.'
    };
  });
  
  return results;
}

function checkSuccessCriteriaCoverage(db, jobId, blueprint) {
  const criteria = blueprint?.success_criteria || [];
  const coverage = db.prepare('SELECT * FROM requirement_coverage WHERE job_id=?').all(jobId);
  
  const results = criteria.map((criterion, index) => {
    const reqId = `S${index + 1}`;
    const match = coverage.find(c => c.requirement_id === reqId || c.requirement_text === criterion);
    return {
      requirement_id: reqId,
      requirement_text: criterion,
      coverage_status: match?.coverage_status || 'unaddressed',
      supporting_candidates: match ? JSON.parse(match.supporting_candidate_ids_json || '[]') : [],
      evidence_refs: match ? JSON.parse(match.evidence_refs_json || '[]') : [],
      test_refs: match ? JSON.parse(match.test_refs_json || '[]') : [],
      gap_or_note: match?.gap_or_note || 'Not yet addressed in coverage tracking.'
    };
  });
  
  return results;
}

function checkClaimVerificationStatus(db, jobId) {
  const claims = db.prepare('SELECT * FROM claims WHERE job_id=?').all(jobId);
  const sources = db.prepare('SELECT * FROM sources WHERE job_id=?').all(jobId);
  
  return claims.map(claim => ({
    claim_id: claim.id,
    claim_text: claim.claim_text,
    verification_status: claim.verification_status,
    confidence_rationale: claim.confidence_rationale,
    evidence_count: (claim.evidence_refs_json ? JSON.parse(claim.evidence_refs_json).length : 0),
    source_independence: claim.source_independence,
    confidence_score: claim.confidence_score,
    date_context: claim.date_context,
    version_context: claim.version_context
  }));
}

function checkExperimentStatus(db, jobId) {
  const experiments = db.prepare('SELECT * FROM experiments WHERE job_id=?').all(jobId);
  
  return experiments.map(exp => ({
    experiment_id: exp.id,
    hypothesis: exp.hypothesis,
    method: exp.method,
    status: exp.status,
    expected_result: exp.expected_result,
    actual_result: exp.actual_result,
    pass_criteria: exp.pass_criteria,
    priority: exp.priority,
    logs_ref: exp.logs_ref
  }));
}

function checkContradictionStatus(db, jobId) {
  const contradictions = db.prepare(`
    SELECT cc.*, c1.claim_text as claim, c2.claim_text as conflicting_claim
    FROM claim_contradictions cc
    LEFT JOIN claims c1 ON cc.claim_id = c1.id
    LEFT JOIN claims c2 ON cc.conflicting_claim_id = c2.id
    WHERE cc.job_id=?
  `).all(jobId);
  
  return contradictions.map(c => ({
    contradiction_id: c.id,
    claim: c.claim,
    conflicting_claim: c.conflicting_claim,
    explanation: c.explanation,
    status: c.status,
    source_count: (c.source_ids_json ? JSON.parse(c.source_ids_json).length : 0)
  }));
}

function checkUnresolvedClaims(db, jobId) {
  const unresolved = db.prepare(`
    SELECT uc.*, c.claim_text as claim
    FROM unresolved_claims uc
    LEFT JOIN claims c ON uc.claim_id = c.id
    WHERE uc.job_id=?
  `).all(jobId);
  
  return unresolved.map(u => ({
    unresolved_id: u.id,
    claim: u.claim,
    question: u.question,
    reason: u.reason,
    status: u.status,
    additional_query: u.additional_query_json ? JSON.parse(u.additional_query_json) : null,
    resolved_at: u.resolved_at
  }));
}

function checkDebateResolution(db, jobId) {
  const rounds = db.prepare('SELECT * FROM debate_rounds WHERE job_id=? ORDER BY round_number').all(jobId);
  
  return rounds.map(round => ({
    round_number: round.round_number,
    meaningful_objections: round.meaningful_objection_count,
    stopping_reason: round.stopping_reason,
    status: round.status,
    minority_report: round.minority_report_json ? JSON.parse(round.minority_report_json) : [],
    unresolved: round.unresolved_json ? JSON.parse(round.unresolved_json) : [],
    resolved: round.resolved_json ? JSON.parse(round.resolved_json) : []
  }));
}

function checkEvaluationQuality(db, jobId) {
  const evaluatorRuns = db.prepare('SELECT * FROM evaluator_runs WHERE job_id=?').all(jobId);
  const evaluations = db.prepare('SELECT * FROM evaluations WHERE job_id=?').all(jobId);
  
  return {
    evaluator_runs: evaluatorRuns.map(run => ({
      run_id: run.id,
      evaluator_provider: run.evaluator_provider_id,
      evaluator_model: run.evaluator_model_id,
      independent: Boolean(run.independent),
      limitation: run.limitation,
      acceptance_threshold: run.acceptance_threshold,
      selection_reason: run.selection_reason,
      disagreement: run.disagreement_json ? JSON.parse(run.disagreement_json) : null,
      minority_notes: run.minority_report_json ? JSON.parse(run.minority_report_json) : [],
      status: run.status
    })),
    candidate_scores: evaluations.map(eval => ({
      candidate_id: eval.candidate_id,
      evaluator_id: eval.evaluator_id,
      scores: eval.score_json ? JSON.parse(eval.score_json) : {},
      rubric: eval.rubric_json ? JSON.parse(eval.rubric_json) : {},
      reasoning: eval.reasoning_summary
    }))
  };
}

function generateQualityGateReport(db, jobId, blueprint, candidates, evaluation, experiment, challenge, debate, improvement, research, factCheck) {
  const now = new Date().toISOString();
  
  const constraintCoverage = checkConstraintCoverage(db, jobId, blueprint);
  const successCoverage = checkSuccessCriteriaCoverage(db, jobId, blueprint);
  const claimVerification = checkClaimVerificationStatus(db, jobId);
  const experimentStatus = checkExperimentStatus(db, jobId);
  const contradictionStatus = checkContradictionStatus(db, jobId);
  const unresolvedClaims = checkUnresolvedClaims(db, jobId);
  const debateResolution = checkDebateResolution(db, jobId);
  const evaluationQuality = checkEvaluationQuality(db, jobId);
  
  const totalConstraints = constraintCoverage.length;
  const coveredConstraints = constraintCoverage.filter(c => c.coverage_status === 'covered').length;
  const partialConstraints = constraintCoverage.filter(c => c.coverage_status === 'partial').length;
  
  const totalSuccessCriteria = successCoverage.length;
  const coveredSuccess = successCoverage.filter(c => c.coverage_status === 'covered').length;
  const partialSuccess = successCoverage.filter(c => c.coverage_status === 'partial').length;
  
  const totalClaims = claimVerification.length;
  const verifiedClaims = claimVerification.filter(c => c.verification_status === 'supported').length;
  const contradictedClaims = claimVerification.filter(c => c.verification_status === 'contradicted').length;
  const unverifiedClaims = claimVerification.filter(c => c.verification_status === 'unverified').length;
  const partiallyVerified = claimVerification.filter(c => c.verification_status === 'partially_supported').length;
  
  const totalExperiments = experimentStatus.length;
  const passedExperiments = experimentStatus.filter(e => e.status === 'passed').length;
  const failedExperiments = experimentStatus.filter(e => e.status === 'failed').length;
  
  const openContradictions = contradictionStatus.filter(c => c.status === 'open').length;
  const openUnresolved = unresolvedClaims.filter(u => u.status === 'open').length;
  
  const hasWinner = evaluation?.winner_id && evaluation.winner_id !== 'none';
  const independentEvaluator = evaluationQuality.evaluator_runs.some(r => r.independent);
  const acceptanceThresholdMet = evaluationQuality.evaluator_runs.some(r => {
    const winnerScore = r.selection_reason && r.acceptance_threshold;
    return winnerScore && r.selection_reason?.includes('met');
  });
  
  const issues = [];
  
  if (totalConstraints > 0 && (coveredConstraints / totalConstraints) < 0.8) {
    issues.push({
      severity: 'high',
      category: 'constraints',
      message: `${totalConstraints - coveredConstraints} of ${totalConstraints} hard constraints not fully addressed.`,
      details: constraintCoverage.filter(c => c.coverage_status !== 'covered').map(c => c.requirement_text)
    });
  }
  
  if (totalSuccessCriteria > 0 && (coveredSuccess / totalSuccessCriteria) < 0.8) {
    issues.push({
      severity: 'high',
      category: 'success_criteria',
      message: `${totalSuccessCriteria - coveredSuccess} of ${totalSuccessCriteria} success criteria not fully addressed.`,
      details: successCoverage.filter(c => c.coverage_status !== 'covered').map(c => c.requirement_text)
    });
  }
  
  if (unverifiedClaims > 0) {
    issues.push({
      severity: 'medium',
      category: 'verification',
      message: `${unverifiedClaims} important claims remain unverified.`,
      details: claimVerification.filter(c => c.verification_status === 'unverified').map(c => c.claim_text)
    });
  }
  
  if (contradictedClaims > 0) {
    issues.push({
      severity: 'high',
      category: 'contradictions',
      message: `${contradictedClaims} claims contradicted by evidence.`,
      details: claimVerification.filter(c => c.verification_status === 'contradicted').map(c => c.claim_text)
    });
  }
  
  if (openContradictions > 0) {
    issues.push({
      severity: 'medium',
      category: 'contradictions',
      message: `${openContradictions} contradictions remain unresolved.`,
      details: contradictionStatus.filter(c => c.status === 'open').map(c => c.explanation)
    });
  }
  
  if (openUnresolved > 0) {
    issues.push({
      severity: 'medium',
      category: 'unresolved',
      message: `${openUnresolved} claims could not be resolved.`,
      details: unresolvedClaims.filter(u => u.status === 'open').map(u => u.question)
    });
  }
  
  if (failedExperiments > 0) {
    issues.push({
      severity: 'medium',
      category: 'experiments',
      message: `${failedExperiments} experiments failed.`,
      details: experimentStatus.filter(e => e.status === 'failed').map(e => e.hypothesis)
    });
  }
  
  if (!hasWinner) {
    issues.push({
      severity: 'high',
      category: 'selection',
      message: 'No winning candidate was selected by the evaluator.',
      details: ['Evaluation did not produce a clear winner above acceptance threshold.']
    });
  }
  
  if (!independentEvaluator) {
    issues.push({
      severity: 'medium',
      category: 'evaluation',
      message: 'Evaluator was not independent (same provider as candidate generators).',
      details: ['Model-family overlap may correlate evaluator with candidate outputs.']
    });
  }
  
  const overallStatus = issues.some(i => i.severity === 'high') ? 'failed' :
                        issues.some(i => i.severity === 'medium') ? 'conditional' : 'passed';
  
  return {
    job_id: jobId,
    overall_status: overallStatus,
    generated_at: now,
    summary: {
      constraints: { total: totalConstraints, covered: coveredConstraints, partial: partialConstraints },
      success_criteria: { total: totalSuccessCriteria, covered: coveredSuccess, partial: partialSuccess },
      claims: { total: totalClaims, verified: verifiedClaims, partially_verified: partiallyVerified, contradicted: contradictedClaims, unverified: unverifiedClaims },
      experiments: { total: totalExperiments, passed: passedExperiments, failed: failedExperiments },
      contradictions: { total: contradictionStatus.length, open: openContradictions },
      unresolved_claims: { total: unresolvedClaims.length, open: openUnresolved },
      has_winner: hasWinner,
      independent_evaluator: independentEvaluator
    },
    details: {
      constraint_coverage: constraintCoverage,
      success_criteria_coverage: successCoverage,
      claim_verification: claimVerification,
      experiment_status: experimentStatus,
      contradiction_status: contradictionStatus,
      unresolved_claims: unresolvedClaims,
      debate_resolution: debateResolution,
      evaluation_quality: evaluationQuality
    },
    issues,
    recommendations: generateRecommendations(issues, blueprint, candidates, evaluation)
  };
}

function generateRecommendations(issues, blueprint, candidates, evaluation) {
  const recommendations = [];
  
  const highIssues = issues.filter(i => i.severity === 'high');
  const mediumIssues = issues.filter(i => i.severity === 'medium');
  
  if (highIssues.length) {
    recommendations.push({
      priority: 'critical',
      action: 'Address all high-severity issues before relying on this answer.',
      rationale: 'High-severity issues indicate fundamental gaps in constraint satisfaction, verification, or candidate selection.'
    });
  }
  
  if (mediumIssues.length) {
    recommendations.push({
      priority: 'important',
      action: 'Review and resolve medium-severity issues where practical.',
      rationale: 'Medium-severity issues reduce confidence but may be acceptable for exploratory work.'
    });
  }
  
  if (!issues.length) {
    recommendations.push({
      priority: 'info',
      action: 'All quality gates passed. The answer is well-supported.',
      rationale: 'All constraints addressed, claims verified, experiments passed, and independent evaluation selected a winner.'
    });
  }
  
  const unverifiedCount = issues.filter(i => i.category === 'verification' || i.category === 'unresolved').length;
  if (unverifiedCount) {
    recommendations.push({
      priority: 'follow-up',
      action: 'Schedule additional research for unverified claims.',
      rationale: 'Unverified claims may change the recommendation if evidence emerges.'
    });
  }
  
  return recommendations;
}

function saveQualityGate(db, jobId, report) {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO quality_gates(
      id, job_id, overall_status, summary_json, details_json, issues_json, recommendations_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, report.overall_status,
    JSON.stringify(report.summary),
    JSON.stringify(report.details),
    JSON.stringify(report.issues),
    JSON.stringify(report.recommendations),
    new Date().toISOString()
  );
  return id;
}

async function runQualityGate({
  db,
  providerManager,
  jobId,
  providers,
  blueprint,
  candidates,
  evaluation,
  experiment,
  challenge,
  debate,
  improvement,
  research,
  factCheck,
  callProvider,
  createStage,
  finishStage,
  parseJson,
  ensureActive
}) {
  const stageId = createStage(db, jobId, 'final-gate', 'quality-gate', providers[0]);
  
  try {
    await ensureActive();
    
    const report = generateQualityGateReport(
      db, jobId, blueprint, candidates, evaluation, experiment, challenge, debate, improvement, research, factCheck
    );
    
    saveQualityGate(db, jobId, report);
    
    finishStage(db, stageId, 'succeeded', report);
    
    return report;
  } catch (error) {
    finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
    throw error;
  }
}

module.exports = {
  checkConstraintCoverage,
  checkSuccessCriteriaCoverage,
  checkClaimVerificationStatus,
  checkExperimentStatus,
  checkContradictionStatus,
  checkUnresolvedClaims,
  checkDebateResolution,
  checkEvaluationQuality,
  generateQualityGateReport,
  saveQualityGate,
  runQualityGate
};