const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../../backend/storage/database');
const {
  normalizeFactCheck,
  saveFactCheck,
  sourceIndependence
} = require('../../backend/intelligence/fact-checker');

test('fact-check output is normalized and validated', () => {
  const normalized = normalizeFactCheck({
    claims: [{
      claim: 'The API is current.',
      status: 'supported',
      source_urls: ['https://example.com/api'],
      rationale: 'The source excerpt states the current behavior.',
      date_context: '2026-01-01',
      version_context: 'v2',
      source_independence: 'unknown',
      confidence_score: 0.9
    }],
    contradictions: [],
    unresolved: []
  });
  assert.equal(normalized.claims[0].confidence_score, 0.9);
  assert.equal(normalized.claims[0].date_context, '2026-01-01');
  assert.equal(normalizeFactCheck({ claims: [], contradictions: [], unresolved: [] }), null);
});

test('source independence distinguishes correlated and independent groups', () => {
  const rows = [
    { url: 'https://example.com/a', independence_group: 'example.com' },
    { url: 'https://example.com/b', independence_group: 'example.com' },
    { url: 'https://other.example/c', independence_group: 'other.example' }
  ];
  assert.equal(sourceIndependence(rows, [
    'https://example.com/a',
    'https://example.com/b'
  ]), 'correlated');
  assert.equal(sourceIndependence(rows, [
    'https://example.com/a',
    'https://other.example/c'
  ]), 'independent');
});

test('fact-check persistence records claims, contradictions, unresolved items, and checks', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-fact-check-'));
  const db = openDatabase(dir);
  try {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO sessions(id, title, created_at, updated_at, status, settings_json)
      VALUES (?, ?, ?, ?, 'queued', '{}')
    `).run('session-1', 'Fact check test', now, now);
    db.prepare(`
      INSERT INTO jobs(id, session_id, status, created_at, budget_limit, usage_summary_json)
      VALUES (?, ?, 'queued', ?, '{}', '{}')
    `).run('job-1', 'session-1', now);
    const sourceRows = [{
      id: 'source-1',
      url: 'https://example.com/api',
      independence_group: 'example.com'
    }];
    const summary = saveFactCheck(db, 'job-1', {
      claims: [{
        claim: 'The API is current.',
        status: 'supported',
        source_urls: ['https://example.com/api'],
        rationale: 'The source excerpt supports it.',
        date_context: '2026-01-01',
        version_context: 'v2',
        source_independence: 'unknown',
        confidence_score: 0.9
      }],
      contradictions: [{
        claim: 'The API is current.',
        conflicting_claim: 'The API is deprecated.',
        source_urls: ['https://example.com/api'],
        explanation: 'The claims conflict.',
        status: 'open'
      }],
      unresolved: [{
        claim: 'The API is current.',
        question: 'Which API version is current?',
        reason: 'The source date is ambiguous.',
        additional_query: 'current API version official docs'
      }]
    }, sourceRows, null);
    assert.equal(summary.claimCount, 1);
    assert.equal(summary.contradictionCount, 1);
    assert.equal(summary.unresolvedCount, 1);
    assert.equal(db.prepare('SELECT count(*) AS count FROM claims WHERE job_id=?').get('job-1').count, 2);
    assert.equal(db.prepare('SELECT count(*) AS count FROM claim_contradictions WHERE job_id=?').get('job-1').count, 1);
    assert.equal(db.prepare('SELECT count(*) AS count FROM unresolved_claims WHERE job_id=?').get('job-1').count, 1);
    assert.equal(db.prepare('SELECT count(*) AS count FROM fact_check_runs WHERE job_id=?').get('job-1').count, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
