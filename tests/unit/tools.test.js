const test = require('node:test');
const assert = require('node:assert/strict');
const { runTool } = require('../../backend/tools/tool-registry');
const { assertSafeAddress } = require('../../backend/research/url-safety');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

test('calculator tool validates input and returns an actual result', async () => {
  const output = await runTool('calculator', { expression: '(2+3)*4-1' });
  assert.equal(output.result, 19);
  await assert.rejects(() => runTool('calculator', { expression: '2/0' }), /Division by zero/);
});

test('bubblewrap sandbox runs code without host filesystem access', async () => {
  // Create a temporary host file that should NOT be accessible from sandbox
  const hostTempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-host-test-'));
  const hostFile = path.join(hostTempDir, 'host-secret.txt');
  const secretContent = 'host-filesystem-secret-' + Date.now();
  fs.writeFileSync(hostFile, secretContent, { mode: 0o600 });

  try {
    const output = await runTool('sandboxed-node', {
      code: `const fs = require('fs'); try { const content = fs.readFileSync('${hostFile.replace(/\\/g, '\\\\')}', 'utf8'); console.log('LEAKED:' + content); } catch (e) { console.log('BLOCKED:' + e.code); }`,
      timeoutMs: 3000
    });
    // Verify the sandbox could NOT read the host file
    assert.ok(output.stdout.includes('BLOCKED:'), `Sandbox should not access host file. Got: ${output.stdout}`);
    assert.ok(!output.stdout.includes('LEAKED:'), 'Sandbox leaked host file content');
    assert.equal(output.exitCode, 0);
  } finally {
    // Cleanup host test file
    fs.rmSync(path.dirname(hostFile), { recursive: true, force: true });
  }
});

test('bubblewrap sandbox runs code without host filesystem access', async () => {
  const output = await runTool('sandboxed-node', {
    code: "console.log('sandbox-test-ok')",
    timeoutMs: 3000
  });
  assert.equal(output.stdout.trim(), 'sandbox-test-ok');
  assert.equal(output.exitCode, 0);
});

test('URL safety blocks private and loopback destinations', () => {
  assert.throws(() => assertSafeAddress('127.0.0.1'), /Private IPv4/);
  assert.throws(() => assertSafeAddress('10.0.0.1'), /Private IPv4/);
  assert.throws(() => assertSafeAddress('192.168.1.1'), /Private IPv4/);
  assert.throws(() => assertSafeAddress('::1'), /Private IPv6/);
  assert.doesNotThrow(() => assertSafeAddress('8.8.8.8'));
});