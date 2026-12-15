const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ENV_PREFIX = 'COUNCIL_PROVIDER_KEY_';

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

function getEnvSecret(reference) {
  const envKey = `${ENV_PREFIX}${reference.toUpperCase()}`;
  return process.env[envKey] || null;
}

async function setSecret(db, filePath, reference, key) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(reference)) {
    throw new Error('invalid secret reference');
  }
  if (typeof key !== 'string' || key.trim().length < 8) {
    throw new Error('API key is too short');
  }
  const envKey = `${ENV_PREFIX}${reference.toUpperCase()}`;
  if (process.env[envKey]) {
    process.env[envKey] = key.trim();
  } else if (db) {
    // Store in database for production persistence
    await db.run(`
      INSERT INTO provider_secrets (reference, secret, created_at, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(reference) DO UPDATE SET secret=excluded.secret, updated_at=excluded.updated_at
    `, reference, key.trim(), new Date().toISOString(), new Date().toISOString());
  } else {
    const config = loadSecretFile(filePath);
    config[reference] = key.trim();
    atomicWriteSecretFile(filePath, config);
  }
}

async function removeSecret(db, filePath, reference) {
  const envKey = `${ENV_PREFIX}${reference.toUpperCase()}`;
  if (process.env[envKey]) {
    delete process.env[envKey];
  } else if (db) {
    await db.run('DELETE FROM provider_secrets WHERE reference=?', reference);
  } else {
    const config = loadSecretFile(filePath);
    delete config[reference];
    atomicWriteSecretFile(filePath, config);
  }
}

async function getSecret(db, filePath, reference) {
  const envSecret = getEnvSecret(reference);
  if (envSecret) return envSecret;
  if (db) {
    const row = await db.get('SELECT secret FROM provider_secrets WHERE reference=?', reference);
    return row?.secret || null;
  }
  const config = loadSecretFile(filePath);
  return config[reference] || null;
}

async function forgetAll(filePath, db) {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith(ENV_PREFIX)) {
      delete process.env[key];
    }
  }
  if (db) {
    await db.run('DELETE FROM provider_secrets');
  } else {
    atomicWriteSecretFile(filePath, {});
  }
}

// Sync versions for backward compatibility (local development and tests)
function setSecretSync(filePath, reference, key) {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(reference)) {
    throw new Error('invalid secret reference');
  }
  if (typeof key !== 'string' || key.trim().length < 8) {
    throw new Error('API key is too short');
  }
  const envKey = `${ENV_PREFIX}${reference.toUpperCase()}`;
  if (process.env[envKey]) {
    process.env[envKey] = key.trim();
  } else {
    const config = loadSecretFile(filePath);
    config[reference] = key.trim();
    atomicWriteSecretFile(filePath, config);
  }
}

function removeSecretSync(filePath, reference) {
  const envKey = `${ENV_PREFIX}${reference.toUpperCase()}`;
  if (process.env[envKey]) {
    delete process.env[envKey];
  } else {
    const config = loadSecretFile(filePath);
    delete config[reference];
    atomicWriteSecretFile(filePath, config);
  }
}

function getSecretSync(filePath, reference) {
  const envSecret = getEnvSecret(reference);
  if (envSecret) return envSecret;
  const config = loadSecretFile(filePath);
  return config[reference] || null;
}

function forgetAllSync(filePath) {
  for (const key of Object.keys(process.env)) {
    if (key.startsWith(ENV_PREFIX)) {
      delete process.env[key];
    }
  }
  atomicWriteSecretFile(filePath, {});
}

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

function getEnvSecret(reference) {
  if (!reference) return null;
  const envKey = `${ENV_PREFIX}${reference.toUpperCase()}`;
  return process.env[envKey] || null;
}

module.exports = { 
  loadSecretFile, 
  setSecret, 
  removeSecret, 
  getSecret, 
  forgetAll, 
  ENV_PREFIX, 
  atomicWriteSecretFile,
  setSecretSync,
  removeSecretSync,
  getSecretSync,
  forgetAllSync
};