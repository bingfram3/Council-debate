const test = require('node:test');
const assert = require('node:assert/strict');
const { createExecutionPlan } = require('../../backend/engine/adaptive-planner');

test('adaptive planner skips expensive stages for quick tasks', () => {
  const plan = createExecutionPlan({
    risk_level: 'low',
    required_evidence: [],
    required_tools: []
  }, 1, 3, 30000);
  assert.equal(plan.mode, 'quick');
  assert.equal(plan.stages.research.required, false);
  assert.equal(plan.stages.experiment.required, false);
  assert.equal(plan.stages.debate.required, false);
  assert.equal(plan.stages.improve.required, false);
});

test('adaptive planner enables evidence and tools only when required', () => {
  const plan = createExecutionPlan({
    risk_level: 'medium',
    required_evidence: ['current API behavior'],
    required_tools: ['calculator']
  }, 2, 5, 60000);
  assert.equal(plan.stages.research.required, true);
  assert.equal(plan.stages.experiment.required, true);
  assert.equal(plan.stages.challenge.required, true);
  assert.equal(plan.stages.debate.required, false);
});
