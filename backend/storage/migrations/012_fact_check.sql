ALTER TABLE claims ADD COLUMN date_context TEXT;
ALTER TABLE claims ADD COLUMN version_context TEXT;
ALTER TABLE claims ADD COLUMN source_independence TEXT NOT NULL DEFAULT 'unknown';
ALTER TABLE claims ADD COLUMN confidence_score REAL;

CREATE TABLE IF NOT EXISTS fact_check_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  stage_id TEXT,
  status TEXT NOT NULL,
  source_count INTEGER NOT NULL DEFAULT 0,
  independent_source_count INTEGER NOT NULL DEFAULT 0,
  date_checks_json TEXT,
  version_checks_json TEXT,
  contradiction_count INTEGER NOT NULL DEFAULT 0,
  unresolved_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (stage_id) REFERENCES stages(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS claim_contradictions (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  claim_id TEXT,
  conflicting_claim_id TEXT,
  source_ids_json TEXT NOT NULL,
  explanation TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE SET NULL,
  FOREIGN KEY (conflicting_claim_id) REFERENCES claims(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS unresolved_claims (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  claim_id TEXT,
  question TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  additional_query_json TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (claim_id) REFERENCES claims(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_fact_check_runs_job ON fact_check_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_claim_contradictions_job ON claim_contradictions(job_id);
CREATE INDEX IF NOT EXISTS idx_unresolved_claims_job ON unresolved_claims(job_id);
