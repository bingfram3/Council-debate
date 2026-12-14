const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('../../backend/storage/database');
const { reserveSync, completeSync } = require('../../backend/security/idempotency');
const { createRateLimiter } = require('../../backend/security/rate-limit');
const { redact } = require('../../backend/security/safe-logger');
const { parseAndRepair } = require('../../backend/security/structured-output');

test('idempotency replays responses and rejects key reuse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-idempotency-'));
  const db = openDatabase(dir);
  try {
    const first = reserveSync(db, 'POST /api/jobs', 'key-123', { task: 'A' });
    assert.equal(first.reserved, true);
    completeSync(db, 'POST /api/jobs', 'key-123', 202, { id: 'job-1' });
    const replay = reserveSync(db, 'POST /api/jobs', 'key-123', { task: 'A' });
    assert.equal(replay.reserved, false);
    assert.equal(replay.existing.body.id, 'job-1');
    assert.throws(
      () => reserveSync(db, 'POST /api/jobs', 'key-123', { task: 'B' }),
      error => error.code === 'IDEMPOTENCY_KEY_REUSE'
    );
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('rate limiter blocks requests after the configured limit', () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 60000 });
  const reply = {
    codeValue: 200,
    headers: {},
    header(name, value) { this.headers[name] = value; return this; },
    code(value) { this.codeValue = value; return this; },
    send() { return this; }
  };
  const request = { ip: '127.0.0.1', headers: {} };
  assert.equal(limiter(request, reply), true);
  assert.equal(limiter(request, reply), true);
  assert.equal(limiter(request, reply), false);
  assert.equal(reply.codeValue, 429);
});

test('safe logger redacts API keys and bearer tokens', () => {
  const output = redact('authorization: Bearer secret-token-value api_key=sk-123456789');
  assert.doesNotMatch(output, /secret-token-value|sk-123456789/);
  assert.match(output, /\[REDACTED\]/);
});

test('structured output repairs invalid JSON once and validates the result', async () => {
  const result = await parseAndRepair({
    text: '{"title":"x"}',
    schemaName: 'candidate',
    repair: async () => JSON.stringify({
      title: 'x',
      approach: 'y',
      method: 'z',
      principle: 'p',
      difference_from_known_approaches: 'd',
      feasibility: 'f',
      evidence: [],
      novelty_status: 'hypothesis',
      assumptions: [],
      advantages: [],
      weaknesses: [],
      risks: [],
      tests_needed: [],
      novelty: 'hypothesis'
    })
  });
  assert.equal(result.repaired, true);
  assert.equal(result.value.title, 'x');
  assert.ok(result.diagnostics.initialErrors.length > 0);
});
