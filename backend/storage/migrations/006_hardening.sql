ALTER TABLE stages ADD COLUMN reason_json TEXT;
ALTER TABLE stages ADD COLUMN diagnostics_json TEXT;

CREATE TABLE IF NOT EXISTS idempotency (
  route TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  status_code INTEGER,
  response_json TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT,
  PRIMARY KEY (route, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency(created_at);
