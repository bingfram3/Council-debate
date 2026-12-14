const test = require('node:test');
const assert = require('node:assert/strict');
const { calculate } = require('../../backend/tools/calculator');
const { validate } = require('../../backend/security/validation');

const BENCHMARKS = [
  {
    id: 'local-planner',
    task: 'Plan a reliable local-first application.',
    constraints: ['No public hosting'],
    successCriteria: ['The plan is actionable'],
    rubric: { correctness: 0.4, feasibility: 0.3, completeness: 0.3 }
  },
  {
    id: 'bounded-calculation',
    task: 'Calculate a bounded numeric result.',
    constraints: ['Use only arithmetic'],
    successCriteria: ['Result equals 4'],
    rubric: { correctness: 1 }
  }
];

test('repeatable Council benchmark set has complete inputs and rubrics', () => {
  for (const benchmark of BENCHMARKS) {
    assert.ok(benchmark.id);
    assert.ok(benchmark.task);
    assert.ok(benchmark.constraints.length);
    assert.ok(benchmark.successCriteria.length);
    assert.ok(Object.values(benchmark.rubric).reduce((sum, weight) => sum + weight, 0) > 0);
  }
});

test('benchmark calculation is reproducible and schema validation is enforced', () => {
  assert.equal(calculate('2+2'), 4);
  assert.equal(calculate('(2+3)*4-1'), 19);
  assert.throws(() => calculate('2/0'), /Division by zero/);
  assert.equal(validate('job', {
    task: 'Benchmark task',
    providerIds: ['a', 'b', 'c'],
    depth: 2,
    maxIterations: 3,
    maxRuntimeMs: 30000
  }).valid, true);
});
