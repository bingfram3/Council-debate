-- Forward migration to add idempotency table for databases that already have migration 001 applied
-- This migration adds the idempotency table which was missing from the original 001_initial.sql

CREATE TABLE IF NOT EXISTS idempotency (
  route TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  status_code INTEGER,
  response_json TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (route, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency(created_at);