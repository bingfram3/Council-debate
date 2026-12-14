const crypto = require('node:crypto');

function requestHash(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function reserveSync(db, route, key, payload) {
  if (!key) return { reserved: true, existing: null };
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)) {
    throw Object.assign(new Error('Invalid idempotency key.'), { code: 'INVALID_IDEMPOTENCY_KEY' });
  }
  const hash = requestHash(payload);
  const existing = db.prepare(`
    SELECT request_hash, state, status_code, response_json
    FROM idempotency WHERE route=? AND idempotency_key=?
  `).get(route, key);
  if (existing) {
    if (existing.request_hash !== hash) {
      throw Object.assign(new Error('Idempotency key was reused for a different request.'), {
        code: 'IDEMPOTENCY_KEY_REUSE'
      });
    }
    if (existing.state === 'in_progress') {
      throw Object.assign(new Error('The idempotent request is still in progress.'), {
        code: 'IDEMPOTENCY_IN_PROGRESS'
      });
    }
    return {
      reserved: false,
      existing: {
        statusCode: existing.status_code,
        body: JSON.parse(existing.response_json || '{}')
      }
    };
  }
  db.prepare(`
    INSERT INTO idempotency(
      route, idempotency_key, request_hash, state, status_code,
      response_json, created_at, completed_at
    ) VALUES (?, ?, ?, 'in_progress', NULL, NULL, ?, NULL)
  `).run(route, key, hash, new Date().toISOString());
  return { reserved: true, existing: null };
}

function completeSync(db, route, key, statusCode, body) {
  if (!key) return;
  db.prepare(`
    UPDATE idempotency
    SET state='completed', status_code=?, response_json=?, completed_at=?
    WHERE route=? AND idempotency_key=?
  `).run(statusCode, JSON.stringify(body), new Date().toISOString(), route, key);
}

function abandonSync(db, route, key) {
  if (!key) return;
  db.prepare('DELETE FROM idempotency WHERE route=? AND idempotency_key=?').run(route, key);
}

async function reserve(db, route, key, payload) {
  if (!key) return { reserved: true, existing: null };
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(key)) {
    throw Object.assign(new Error('Invalid idempotency key.'), { code: 'INVALID_IDEMPOTENCY_KEY' });
  }
  const hash = requestHash(payload);
  const existing = await db.get(`
    SELECT request_hash, state, status_code, response_json
    FROM idempotency WHERE route=? AND idempotency_key=?
  `, route, key);
  if (existing) {
    if (existing.request_hash !== hash) {
      throw Object.assign(new Error('Idempotency key was reused for a different request.'), {
        code: 'IDEMPOTENCY_KEY_REUSE'
      });
    }
    if (existing.state === 'in_progress') {
      throw Object.assign(new Error('The idempotent request is still in progress.'), {
        code: 'IDEMPOTENCY_IN_PROGRESS'
      });
    }
    return {
      reserved: false,
      existing: {
        statusCode: existing.status_code,
        body: JSON.parse(existing.response_json || '{}')
      }
    };
  }
  await db.run(`
    INSERT INTO idempotency(
      route, idempotency_key, request_hash, state, status_code,
      response_json, created_at, completed_at
    ) VALUES (?, ?, ?, 'in_progress', NULL, NULL, ?, NULL)
  `, route, key, hash, new Date().toISOString());
  return { reserved: true, existing: null };
}

async function complete(db, route, key, statusCode, body) {
  if (!key) return;
  await db.run(`
    UPDATE idempotency
    SET state='completed', status_code=?, response_json=?, completed_at=?
    WHERE route=? AND idempotency_key=?
  `, statusCode, JSON.stringify(body), new Date().toISOString(), route, key);
}

async function abandon(db, route, key) {
  if (!key) return;
  await db.run('DELETE FROM idempotency WHERE route=? AND idempotency_key=?', route, key);
}

module.exports = { 
  reserve, 
  complete, 
  abandon, 
  requestHash,
  reserveSync,
  completeSync,
  abandonSync
};