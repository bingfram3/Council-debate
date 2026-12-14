const test = require('node:test');
const assert = require('node:assert/strict');
const { validate } = require('../../backend/security/validation');

test('task and job schemas reject malformed structured input', () => {
  const task = {
    task_id: 'task-test',
    objective: 'Build a reliable planner',
    task_type: 'software',
    constraints: ['No public hosting'],
    success_criteria: ['A test passes'],
    assumptions: [],
    unknowns: [],
    required_capabilities: ['code'],
    required_evidence: [],
    required_tools: [],
    clarifying_questions: [],
    difficulty: 'medium',
    risk_level: 'medium',
    output_format: 'answer',
    language: 'English'
  };
  assert.equal(validate('task', task).valid, true);
  assert.equal(validate('task', { ...task, risk_level: 'unknown' }).valid, false);

  assert.equal(validate('job', {
    task: 'Plan a project',
    providerIds: ['provider-1', 'provider-2', 'provider-3'],
    depth: 2,
    mode: 'answer',
    language: '',
    maxRuntimeMs: 180000,
    autonomy: 'guided'
  }).valid, true);
  assert.equal(validate('job', {
    task: '',
    providerIds: [],
    depth: 9
  }).valid, false);
});
