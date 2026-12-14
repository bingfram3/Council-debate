const crypto = require('node:crypto');

const BENCHMARKS = {
  'local-planner': {
    id: 'local-planner',
    category: 'planning',
    task: 'Plan a reliable local-first application with SQLite persistence, provider abstraction, and local-only API.',
    constraints: ['No public hosting', 'Single binary deployment', 'Works offline after setup'],
    successCriteria: ['Plan includes stack selection', 'Plan includes data schema', 'Plan includes provider abstraction', 'Plan is actionable for a coding agent'],
    rubric: { correctness: 0.4, feasibility: 0.3, completeness: 0.3 },
    tags: ['architecture', 'local-first', 'sqlite'],
    difficulty: 'medium',
    expectedTimeMs: 120000
  },
  'bounded-calculation': {
    id: 'bounded-calculation',
    category: 'coding',
    task: 'Calculate compound interest: principal=1000, rate=0.05, years=10, monthly compounding.',
    constraints: ['Use only arithmetic operations', 'No external libraries'],
    successCriteria: ['Result equals 1647.01 (rounded to 2 decimals)'],
    rubric: { correctness: 1 },
    tags: ['arithmetic', 'finance'],
    difficulty: 'low',
    expectedTimeMs: 30000
  },
  'research-synthesis': {
    id: 'research-synthesis',
    category: 'research',
    task: 'Summarize the key differences between SQLite WAL mode and rollback journal mode for a local application.',
    constraints: ['Cite at least 2 authoritative sources', 'Distinguish fact from opinion'],
    successCriteria: ['Identifies 3+ key differences', 'Sources are credible', 'No hallucinated features'],
    rubric: { correctness: 0.5, completeness: 0.3, evidence: 0.2 },
    tags: ['sqlite', 'database', 'comparison'],
    difficulty: 'medium',
    expectedTimeMs: 180000
  },
  'code-review': {
    id: 'code-review',
    category: 'analysis',
    task: 'Review this code snippet for bugs: function add(a, b) { return a - b; }',
    constraints: ['Identify the bug', 'Explain the fix', 'Provide corrected code'],
    successCriteria: ['Bug identified correctly', 'Fix is minimal and correct'],
    rubric: { correctness: 0.6, completeness: 0.4 },
    tags: ['debugging', 'javascript'],
    difficulty: 'low',
    expectedTimeMs: 60000
  },
  'troubleshooting': {
    id: 'troubleshooting',
    category: 'troubleshooting',
    task: 'A Node.js app crashes with "EADDRINUSE" on port 3000. Provide a step-by-step diagnostic and resolution.',
    constraints: ['Include commands to identify the process', 'Include graceful shutdown', 'Include prevention'],
    successCriteria: ['Diagnostic steps are correct', 'Resolution works', 'Prevention is practical'],
    rubric: { correctness: 0.4, feasibility: 0.3, completeness: 0.3 },
    tags: ['nodejs', 'networking', 'debugging'],
    difficulty: 'medium',
    expectedTimeMs: 120000
  },
  'api-design': {
    id: 'api-design',
    category: 'design',
    task: 'Design a REST API for a task management system with projects, tasks, and comments. Include endpoints, request/response schemas, and error handling.',
    constraints: ['Follow REST conventions', 'Include pagination', 'Version the API'],
    successCriteria: ['All CRUD operations covered', 'Schemas are complete', 'Error responses defined'],
    rubric: { correctness: 0.35, completeness: 0.35, feasibility: 0.3 },
    tags: ['api', 'rest', 'design'],
    difficulty: 'high',
    expectedTimeMs: 240000
  },
  'invention-algorithm': {
    id: 'invention-algorithm',
    category: 'invention',
    task: 'Propose a novel algorithm for deduplicating large datasets with limited memory. Explain the approach, trade-offs, and provide pseudocode.',
    constraints: ['Must be genuinely novel or a novel combination', 'Analyze time/space complexity', 'Identify assumptions'],
    successCriteria: ['Algorithm is clearly described', 'Complexity analysis included', 'Trade-offs acknowledged'],
    rubric: { innovation: 0.4, feasibility: 0.3, completeness: 0.3 },
    tags: ['algorithm', 'deduplication', 'novelty'],
    difficulty: 'high',
    expectedTimeMs: 300000
  },
  'security-audit': {
    id: 'security-audit',
    category: 'analysis',
    task: 'Audit this authentication flow for vulnerabilities: user provides email, system sends magic link, clicking link logs user in via JWT in localStorage.',
    constraints: ['Identify at least 3 issues', 'Rate severity', 'Suggest mitigations'],
    successCriteria: ['Issues are real and specific', 'Severity ratings justified', 'Mitigations are practical'],
    rubric: { correctness: 0.5, completeness: 0.3, feasibility: 0.2 },
    tags: ['security', 'auth', 'jwt'],
    difficulty: 'medium',
    expectedTimeMs: 180000
  }
};

const HELD_OUT_BENCHMARKS = {
  'heldout-refactor': {
    id: 'heldout-refactor',
    category: 'coding',
    task: 'Refactor this synchronous file processing code to use streams for memory efficiency.',
    constraints: ['Use Node.js streams', 'Handle backpressure', 'Preserve error handling'],
    successCriteria: ['Stream-based implementation', 'Memory usage is bounded', 'Errors propagate correctly'],
    rubric: { correctness: 0.5, feasibility: 0.3, completeness: 0.2 },
    tags: ['nodejs', 'streams', 'refactoring'],
    difficulty: 'medium',
    expectedTimeMs: 180000
  },
  'heldout-architecture': {
    id: 'heldout-architecture',
    category: 'design',
    task: 'Design a plugin system for a CLI tool where plugins can add commands, hooks, and shared utilities.',
    constraints: ['Dynamic loading', 'Plugin isolation', 'Version compatibility'],
    successCriteria: ['Architecture supports all requirements', 'Isolation mechanism described', 'Version handling included'],
    rubric: { correctness: 0.4, feasibility: 0.3, completeness: 0.3 },
    tags: ['plugin', 'cli', 'architecture'],
    difficulty: 'high',
    expectedTimeMs: 300000
  }
};

function recordBenchmark(db, jobId, benchmarkId, baselineType, result, sampleSize = 1) {
  const benchmark = BENCHMARKS[benchmarkId] || HELD_OUT_BENCHMARKS[benchmarkId];
  if (!benchmark) throw Object.assign(new Error('Unknown benchmark.'), { code: 'UNKNOWN_BENCHMARK' });
  db.prepare(`
    INSERT INTO benchmark_runs(
      id, job_id, benchmark_id, baseline_type, rubric_json, result_json, sample_size, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    crypto.randomUUID(), jobId, benchmarkId, baselineType,
    JSON.stringify(benchmark.rubric), JSON.stringify(result), sampleSize,
    new Date().toISOString()
  );
}

function getAllBenchmarks() {
  return { ...BENCHMARKS, ...HELD_OUT_BENCHMARKS };
}

function getBenchmarksByCategory(category) {
  const all = getAllBenchmarks();
  return Object.values(all).filter(b => b.category === category);
}

function getHeldOutBenchmarks() {
  return HELD_OUT_BENCHMARKS;
}

function compareResults(current, baseline) {
  if (!baseline) return { improved: null, delta: null, details: 'No baseline provided.' };
  
  const currentScore = current.weighted_score || current.score || 0;
  const baselineScore = baseline.weighted_score || baseline.score || 0;
  const delta = currentScore - baselineScore;
  
  return {
    improved: delta > 0.1,
    regressed: delta < -0.1,
    delta: Number(delta.toFixed(3)),
    currentScore: Number(currentScore.toFixed(3)),
    baselineScore: Number(baselineScore.toFixed(3)),
    details: delta > 0.1 ? 'Significant improvement' : delta < -0.1 ? 'Regression detected' : 'Within noise margin'
  };
}

function recordRegressionCheck(db, jobId, benchmarkId, currentResult, baselineResults) {
  const latestBaseline = baselineResults
    .filter(r => r.benchmark_id === benchmarkId)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
  
  if (!latestBaseline) return null;
  
  const comparison = compareResults(currentResult, JSON.parse(latestBaseline.result_json));
  const id = crypto.randomUUID();
  
  db.prepare(`
    INSERT INTO regression_checks(
      id, job_id, benchmark_id, baseline_run_id, current_score, baseline_score, delta, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id, jobId, benchmarkId, latestBaseline.id,
    comparison.currentScore, comparison.baselineScore, comparison.delta,
    comparison.regressed ? 'regression' : comparison.improved ? 'improved' : 'stable',
    new Date().toISOString()
  );
  
  return comparison;
}

module.exports = {
  BENCHMARKS,
  HELD_OUT_BENCHMARKS,
  recordBenchmark,
  getAllBenchmarks,
  getBenchmarksByCategory,
  getHeldOutBenchmarks,
  compareResults,
  recordRegressionCheck
};