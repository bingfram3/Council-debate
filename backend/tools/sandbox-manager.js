const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { VM } = require('vm2');

const IS_VERCEL = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
const IS_LINUX = os.platform() === 'linux';

function getNodeBinaryPath() {
  // In CI environments, Node may be installed in a different location
  const envNodePath = process.env.NODE_PATH || process.execPath;
  return path.resolve(envNodePath);
}

async function runSandboxedCodeBwrap(code, options = {}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-sandbox-'));
  const codePath = path.join(tempDir, 'code.js');
  fs.writeFileSync(codePath, String(code), { mode: 0o600 });
  const timeoutMs = Math.min(5000, Math.max(100, options.timeoutMs || 3000));
  const outputLimit = Math.min(20000, Math.max(1000, options.outputLimit || 20000));
  const node = getNodeBinaryPath();
  
  // Get the directory containing Node binary and its dependencies
  const nodeDir = path.dirname(node);
  const nodeLibDir = path.join(nodeDir, '../lib');
  
  const args = [
    '--ro-bind', '/usr', '/usr',
    '--ro-bind', '/bin', '/bin',
    '--ro-bind', '/lib', '/lib',
    '--ro-bind', '/lib64', '/lib64',
    '--ro-bind', '/usr/local', '/usr/local',
    '--ro-bind', nodeDir, nodeDir,
    '--ro-bind', nodeLibDir, nodeLibDir,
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

async function runSandboxedCodeVm(code, options = {}) {
  const timeoutMs = Math.min(5000, Math.max(100, options.timeoutMs || 3000));
  const outputLimit = Math.min(20000, Math.max(1000, options.outputLimit || 20000));

  const vm = new VM({
    timeout: timeoutMs,
    sandbox: {
      console: {
        log: (...args) => { /* captured via return value */ },
        error: (...args) => { /* captured via return value */ },
        warn: (...args) => { /* captured via return value */ }
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      Math,
      JSON,
      Date,
      Object,
      Array,
      String,
      Number,
      Boolean,
      Map,
      Set,
      Promise,
      RegExp,
      Error,
      parseInt,
      parseFloat,
      isNaN,
      isFinite,
      encodeURI,
      decodeURI,
      encodeURIComponent,
      decodeURIComponent
    },
    eval: false,
    wasm: false,
    fixAsync: true
  });

  const wrappedCode = `
    const __output = [];
    const __error = [];
    const console = {
      log: (...args) => __output.push(args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')),
      error: (...args) => __error.push(args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ')),
      warn: (...args) => __error.push(args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' '))
    };
    try {
      ${code}
    } catch (e) {
      __error.push(e.message + '\\n' + (e.stack || ''));
    }
    { stdout: __output.join('\\n'), stderr: __error.join('\\n') }
  `;

  try {
    const result = await vm.run(wrappedCode);
    const stdout = (result?.stdout || '').slice(0, outputLimit);
    const stderr = (result?.stderr || '').slice(0, outputLimit);
    return { stdout, stderr, exitCode: stderr ? 1 : 0 };
  } catch (error) {
    if (error.message.includes('timeout') || error.message.includes('Timeout')) {
      throw new Error('Sandbox execution timed out.');
    }
    throw new Error(`Sandbox exited with error: ${error.message}`);
  }
}

async function runSandboxedCode(code, options = {}) {
  if (IS_VERCEL || !IS_LINUX) {
    // In production/Vercel, bwrap is not available
    // Throw an error instead of falling back to VM2
    // VM2 is not a secure sandbox for untrusted code
    throw new Error('Code execution is not available in production environment. ' +
      'Secure sandbox (bwrap) is not available. ' +
      'Please configure a secure isolated execution environment (e.g., Vercel Sandbox) for production use.');
  }
  try {
    return await runSandboxedCodeBwrap(code, options);
  } catch (error) {
    // Fail closed: do not fall back to VM2
    // VM2 is not a secure sandbox for untrusted code
    throw error;
  }
}

module.exports = { runSandboxedCode, runSandboxedCodeBwrap };