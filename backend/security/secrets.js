const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function loadSecretFile(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('provider configuration must be a JSON object');
    }
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function atomicWriteSecretFile(filePath, value) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    const handle = fs.openSync(temp, 'r');
    try {
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    fs.renameSync(temp, filePath);
    if (process.platform !== 'win32') fs.chmodSync(filePath, 0o600);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
}

function setSecret(filePath, reference, key) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(reference)) {
    throw new Error('invalid secret reference');
  }
  if (typeof key !== 'string' || key.trim().length < 8) {
    throw new Error('API key is too short');
  }
  const config = loadSecretFile(filePath);
  config[reference] = key.trim();
  atomicWriteSecretFile(filePath, config);
}

function removeSecret(filePath, reference) {
  const config = loadSecretFile(filePath);
  delete config[reference];
  atomicWriteSecretFile(filePath, config);
}

function getSecret(filePath, reference) {
  const config = loadSecretFile(filePath);
  return config[reference] || null;
}

function forgetAll(filePath) {
  atomicWriteSecretFile(filePath, {});
}

module.exports = { loadSecretFile, setSecret, removeSecret, getSecret, forgetAll };
