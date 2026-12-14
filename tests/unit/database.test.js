const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../../backend/storage/database');

test('database migrations create the required Council records', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-db-'));
  const db = openDatabase(dir);
  try {
    const tables = new Set(db.prepare(`
      SELECT name FROM sqlite_master WHERE type='table'
    `).all().map(row => row.name));
    for (const table of [
      'sessions', 'jobs', 'stages', 'candidates', 'sources', 'claims',
      'experiments', 'evaluations', 'decisions', 'usage', 'exploration_runs',
      'candidate_relationships', 'requirement_coverage', 'job_events',
      'tool_runs', 'approvals', 'provider_profiles', 'role_assignments',
      'role_performance', 'research_queries', 'research_gaps',
      'fact_check_runs', 'claim_contradictions', 'unresolved_claims',
      'debate_rounds', 'evaluator_runs'
    ]) {
      assert.ok(tables.has(table), `missing ${table}`);
    }
    assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.ok(tables.has('idempotency'));
    const stageColumns = new Set(db.prepare('PRAGMA table_info(stages)').all().map(row => row.name));
    assert.ok(stageColumns.has('reason_json'));
    assert.ok(stageColumns.has('diagnostics_json'));
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
