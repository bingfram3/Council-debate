CREATE TABLE IF NOT EXISTS role_assignments (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  primary_provider_id TEXT NOT NULL,
  primary_model_id TEXT,
  provider_family TEXT,
  candidate_provider_ids_json TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  schema_json TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS role_performance (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  stage_type TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  quality_score REAL,
  failure_code TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_role_assignments_job ON role_assignments(job_id);
CREATE INDEX IF NOT EXISTS idx_role_performance_job ON role_performance(job_id);
