CREATE TABLE IF NOT EXISTS exploration_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  exploration_lens TEXT NOT NULL,
  approach_family_id TEXT,
  assigned_role TEXT,
  instructions_summary TEXT,
  result_candidate_ids_json TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS candidate_relationships (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  source_candidate_id TEXT NOT NULL,
  target_candidate_id TEXT NOT NULL,
  relationship_type TEXT NOT NULL,
  explanation TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (source_candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
  FOREIGN KEY (target_candidate_id) REFERENCES candidates(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS requirement_coverage (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  requirement_id TEXT NOT NULL,
  requirement_text TEXT NOT NULL,
  coverage_status TEXT NOT NULL,
  supporting_candidate_ids_json TEXT,
  evidence_refs_json TEXT,
  test_refs_json TEXT,
  gap_or_note TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS provider_profiles (
  id TEXT PRIMARY KEY,
  provider_type TEXT NOT NULL,
  display_name TEXT NOT NULL,
  model_id TEXT NOT NULL,
  base_url TEXT,
  capability_snapshot_json TEXT,
  secret_reference TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
