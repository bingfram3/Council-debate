const crypto = require('node:crypto');

function saveCheckpoint(db, jobId, checkpointType, checkpointData) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO checkpoints(
      id, job_id, checkpoint_type, checkpoint_data_json, created_at
    ) VALUES (?, ?, ?, ?, ?)
  `).run(id, jobId, checkpointType, JSON.stringify(checkpointData), now);
  return id;
}

function getLatestCheckpoint(db, jobId, checkpointType) {
  const row = db.prepare(`
    SELECT checkpoint_data_json FROM checkpoints
    WHERE job_id=? AND checkpoint_type=?
    ORDER BY created_at DESC LIMIT 1
  `).get(jobId, checkpointType);
  if (!row?.checkpoint_data_json) return null;
  try {
    return JSON.parse(row.checkpoint_data_json);
  } catch {
    return null;
  }
}

function getAllCheckpoints(db, jobId) {
  const rows = db.prepare(`
    SELECT checkpoint_type, checkpoint_data_json, created_at FROM checkpoints
    WHERE job_id=? ORDER BY created_at ASC
  `).all(jobId);
  return rows.map(r => ({
    type: r.checkpoint_type,
    data: JSON.parse(r.checkpoint_data_json || '{}'),
    created_at: r.created_at
  }));
}

function createCheckpointTable(db) {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS checkpoints (
      id UUID PRIMARY KEY,
      job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      checkpoint_type TEXT NOT NULL,
      checkpoint_data_json JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )
  `).run();
  db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_checkpoints_job ON checkpoints(job_id)
  `).run();
  db.prepare(`
    CREATE INDEX IF NOT EXISTS idx_checkpoints_type ON checkpoints(checkpoint_type)
  `).run();
}

async function saveCheckpointAsync(db, jobId, checkpointType, checkpointData) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await db.run(`
    INSERT INTO checkpoints(
      id, job_id, checkpoint_type, checkpoint_data_json, created_at
    ) VALUES (?, ?, ?, ?, ?)
  `, id, jobId, checkpointType, JSON.stringify(checkpointData), now);
  return id;
}

async function getLatestCheckpointAsync(db, jobId, checkpointType) {
  const row = await db.get(`
    SELECT checkpoint_data_json FROM checkpoints
    WHERE job_id=? AND checkpoint_type=?
    ORDER BY created_at DESC LIMIT 1
  `, jobId, checkpointType);
  if (!row?.checkpoint_data_json) return null;
  try {
    return JSON.parse(row.checkpoint_data_json);
  } catch {
    return null;
  }
}

async function getAllCheckpointsAsync(db, jobId) {
  const rows = await db.all(`
    SELECT checkpoint_type, checkpoint_data_json, created_at FROM checkpoints
    WHERE job_id=? ORDER BY created_at ASC
  `, jobId);
  return rows.map(r => ({
    type: r.checkpoint_type,
    data: JSON.parse(r.checkpoint_data_json || '{}'),
    created_at: r.created_at
  }));
}

module.exports = {
  saveCheckpoint,
  getLatestCheckpoint,
  getAllCheckpoints,
  createCheckpointTable,
  saveCheckpointAsync,
  getLatestCheckpointAsync,
  getAllCheckpointsAsync
};