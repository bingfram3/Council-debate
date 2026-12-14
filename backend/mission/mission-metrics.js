function calculateMissionMetrics(db, jobId) {
  const candidates = db.prepare('SELECT * FROM candidates WHERE job_id=?').all(jobId);
  const sources = db.prepare('SELECT * FROM sources WHERE job_id=?').all(jobId);
  const claims = db.prepare('SELECT * FROM claims WHERE job_id=?').all(jobId);
  const experiments = db.prepare('SELECT * FROM experiments WHERE job_id=?').all(jobId);
  const coverage = db.prepare('SELECT * FROM requirement_coverage WHERE job_id=?').all(jobId);
  const relationships = db.prepare('SELECT * FROM candidate_relationships WHERE job_id=?').all(jobId);
  const lenses = new Set(candidates.map(candidate => candidate.exploration_lens).filter(Boolean));
  const covered = coverage.filter(row => row.coverage_status === 'covered').length;
  const supported = claims.filter(row => row.verification_status === 'supported').length;
  const tested = experiments.filter(row => row.status === 'passed' || row.status === 'failed').length;
  const duplicates = relationships.filter(row => row.relationship_type === 'duplicate').length;
  return {
    approachDiversity: candidates.length ? Number((lenses.size / candidates.length).toFixed(2)) : 0,
    constraintCoverage: coverage.length ? Number((covered / coverage.length).toFixed(2)) : 0,
    evidenceCoverage: claims.length ? Number((supported / claims.length).toFixed(2)) : 0,
    testCoverage: experiments.length ? Number((tested / experiments.length).toFixed(2)) : 0,
    duplicateRate: candidates.length ? Number((duplicates / candidates.length).toFixed(2)) : 0,
    sourceCount: sources.length,
    candidateCount: candidates.length,
    claimCount: claims.length,
    experimentCount: experiments.length,
    limitation: 'Metrics describe recorded project evidence, not exhaustive solution-space search.'
  };
}

module.exports = { calculateMissionMetrics };
