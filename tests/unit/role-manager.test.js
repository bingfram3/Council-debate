const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../../backend/storage/database');
const {
  assignRoles,
  providerCandidatesForRole,
  callRoleProvider,
  saveRoleAssignments
} = require('../../backend/intelligence/role-manager');

test('role assignment keeps stable role IDs and multiple provider candidates', () => {
  const plan = assignRoles({
    required_capabilities: ['planning', 'research', 'innovation', 'adversarial-review', 'evaluation', 'synthesis']
  }, [
    { id: 'p1', providerType: 'openai', modelId: 'model-a' },
    { id: 'p2', providerType: 'anthropic', modelId: 'model-b' },
    { id: 'p3', providerType: 'gemini', modelId: 'model-c' }
  ]);
  assert.ok(plan.assignments.strategist);
  assert.ok(plan.assignments.researcher);
  assert.ok(plan.assignments.evaluator);
  assert.equal(providerCandidatesForRole(plan, 'researcher').length, 3);
  assert.equal(plan.overlap, false);
});

test('role provider reassignment falls back after a failed primary', async () => {
  const plan = assignRoles({
    required_capabilities: ['research']
  }, [
    { id: 'p1', providerType: 'openai', modelId: 'model-a' },
    { id: 'p2', providerType: 'anthropic', modelId: 'model-b' }
  ]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-role-'));
  const db = openDatabase(dir);
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sessions(id, title, created_at, updated_at, status, settings_json)
      VALUES (?, ?, ?, ?, 'queued', '{}')
    `).run('session-1', 'Role test', now, now);
    db.prepare(`
      INSERT INTO jobs(id, session_id, status, created_at, budget_limit, usage_summary_json)
      VALUES (?, ?, 'queued', ?, '{}', '{}')
    `).run('job-1', 'session-1', now);
    saveRoleAssignments(db, 'job-1', plan);
    const result = await callRoleProvider({
      rolePlan: plan,
      role: 'researcher',
      fallbackProviderId: 'p2',
      callProvider: async providerId => {
        if (providerId === 'p2') throw Object.assign(new Error('provider failed'), { code: 'PROVIDER_OUTAGE' });
        return { text: 'fallback result' };
      },
      db,
      jobId: 'job-1',
      stageType: 'research'
    });
    assert.equal(result.providerId, 'p1');
    assert.equal(result.reassigned, true);
    assert.equal(db.prepare('SELECT count(*) AS count FROM role_performance').get().count, 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
