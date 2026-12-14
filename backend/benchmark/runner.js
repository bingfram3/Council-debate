const crypto = require('node:crypto');

const BENCHMARKS = {
  'local-planner': {
    id: 'local-planner',
    task: 'Plan a reliable local-first application.',
    constraints: ['No public hosting'],
    successCriteria: ['The plan is actionable'],
    rubric: { correctness: 0.4, feasibility: 0.3, completeness: 0.3 }
  },
  'bounded-calculation': {
    id: 'bounded-calculation',
    task: 'Calculate a bounded numeric result.',
    constraints: ['Use only arithmetic'],
    successCriteria: ['Result equals 4'],
    rubric: { correctness: 1 }
  }
};

function recordBenchmark(db, jobId, benchmarkId, baselineType, result, sampleSize = 1) {
  const benchmark = BENCHMARKS[benchmarkId];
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

module.exports = { BENCHMARKS, recordBenchmark };
