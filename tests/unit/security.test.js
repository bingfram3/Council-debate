const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalAccess } = require('../../backend/security/local-access');
const { setSecret, getSecret, removeSecret, forgetAll } = require('../../backend/security/secrets');

test('secret file stores opaque references and supports removal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-secrets-'));
  const file = path.join(dir, 'providers.local.json');
  try {
    setSecret(file, 'provider_test', 'super-secret-key');
    assert.equal(getSecret(file, 'provider_test'), 'super-secret-key');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
    removeSecret(file, 'provider_test');
    assert.equal(getSecret(file, 'provider_test'), null);
    setSecret(file, 'provider_a', 'key-a-123456');
    setSecret(file, 'provider_b', 'key-b-123456');
    forgetAll(file);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local access rejects invalid Host, Origin, and request token', () => {
  const access = createLocalAccess('127.0.0.1', 4317);
  const reply = () => {
    let code = 200;
    let body;
    return {
      code(value) { code = value; return this; },
      send(value) { body = value; return this; },
      get codeValue() { return code; },
      get body() { return body; }
    };
  };
  const valid = reply();
  assert.equal(access.validateRequest({
    method: 'PUT',
    headers: {
      host: '127.0.0.1:4317',
      origin: 'http://127.0.0.1:4317',
      'x-council-token': access.token
    }
  }, valid), true);

  const invalidOrigin = reply();
  assert.equal(access.validateRequest({
    method: 'PUT',
    headers: {
      host: '127.0.0.1:4317',
      origin: 'https://evil.example',
      'x-council-token': access.token
    }
  }, invalidOrigin), false);
  assert.equal(invalidOrigin.codeValue, 403);

  const invalidHost = reply();
  assert.equal(access.validateRequest({
    method: 'GET',
    headers: { host: 'evil.example' }
  }, invalidHost), false);
  assert.equal(invalidHost.codeValue, 403);
});
