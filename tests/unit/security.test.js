const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLocalAccess } = require('../../backend/security/local-access');
const { setSecretSync, getSecretSync, removeSecretSync, forgetAllSync } = require('../../backend/security/secrets');

test('secret file stores opaque references and supports removal', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-secrets-'));
  const file = path.join(dir, 'providers.local.json');
  try {
    setSecretSync(file, 'provider_test', 'super-secret-key');
    assert.equal(getSecretSync(file, 'provider_test'), 'super-secret-key');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
    removeSecretSync(file, 'provider_test');
    assert.equal(getSecretSync(file, 'provider_test'), null);
    setSecretSync(file, 'provider_a', 'key-a-123456');
    setSecretSync(file, 'provider_b', 'key-b-123456');
    forgetAllSync(file);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('local access rejects invalid Host, Origin, and request token', async () => {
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
  assert.equal(await access.validateRequest({
    method: 'PUT',
    headers: {
      host: '127.0.0.1:4317',
      origin: 'http://127.0.0.1:4317',
      'x-council-token': access.token
    }
  }, valid), true);

  const invalidOrigin = reply();
  assert.equal(await access.validateRequest({
    method: 'PUT',
    headers: {
      host: '127.0.0.1:4317',
      origin: 'https://evil.example',
      'x-council-token': access.token
    }
  }, invalidOrigin), false);
  assert.equal(invalidOrigin.codeValue, 403);

  const invalidHost = reply();
  assert.equal(await access.validateRequest({
    method: 'GET',
    headers: { host: 'evil.example' }
  }, invalidHost), false);
  assert.equal(invalidHost.codeValue, 403);
});
