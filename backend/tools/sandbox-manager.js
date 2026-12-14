const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

async function runSandboxedCode(code, options = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sandbox-'));
  const codePath = path.join(tempDir, 'code.js');
  fs.writeFileSync(codePath, String(code), { mode: 0o600 });
  const timeoutMs = Math.min(5000, Math.max(100, options.timeoutMs || 3000));
  const outputLimit = Math.min(20000, Math.max(1000, options.outputLimit || 20000));
  const node = process.execPath;
  const args = [
    '--ro-bind', '/usr', '/usr',
    '--ro-bind', '/bin', '/bin',
    '--ro-bind', '/lib', '/lib',
    '--ro-bind', '/lib64', '/lib64',
    '--ro-bind', '/usr/local', '/usr/local',
    '--proc', '/proc',
    '--dev', '/dev',
    '--tmpfs', '/tmp',
    '--tmpfs', '/home',
    '--ro-bind', codePath, '/tmp/code.js',
    '--unshare-all',
    '--new-session',
    '--die-with-parent',
    '--chdir', '/tmp',
    '--', node, '/tmp/code.js'
  ];

  return new Promise((resolve, reject) => {
    const child = spawn('bwrap', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' }
    });
    let stdout = '';
    let stderr = '';
    let finished = false;
    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      child.kill('SIGKILL');
      reject(new Error('Sandbox execution timed out.'));
    }, timeoutMs);

    child.stdout.on('data', chunk => {
      stdout += chunk.toString();
      if (stdout.length > outputLimit) {
        stdout = stdout.slice(0, outputLimit);
        child.kill('SIGKILL');
      }
    });
    child.stderr.on('data', chunk => {
      stderr += chunk.toString();
      if (stderr.length > outputLimit) {
        stderr = stderr.slice(0, outputLimit);
        child.kill('SIGKILL');
      }
    });
    child.on('error', error => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', codeNumber => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      fs.rmSync(tempDir, { recursive: true, force: true });
      if (codeNumber !== 0) {
        reject(new Error(`Sandbox exited with code ${codeNumber}: ${stderr.slice(0, 500)}`));
      } else {
        resolve({ stdout: stdout.slice(0, outputLimit), stderr: stderr.slice(0, outputLimit), exitCode: codeNumber });
      }
    });
  });
}

module.exports = { runSandboxedCode };
