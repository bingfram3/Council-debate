CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS checkpoints (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  checkpoint_type TEXT NOT NULL,
  checkpoint_data_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_checkpoints_job ON checkpoints(job_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_type ON checkpoints(checkpoint_type);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  status TEXT NOT NULL,
  task_blueprint_json TEXT,
  final_output TEXT,
  settings_json TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  cancelled_at TEXT,
  budget_limit TEXT,
  usage_summary_json TEXT,
  error_summary TEXT,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS stages (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  parent_stage_id TEXT,
  stage_type TEXT NOT NULL,
  status TEXT NOT NULL,
  assigned_role TEXT,
  provider_id TEXT,
  model_id TEXT,
  input_json TEXT,
  output_json TEXT,
  started_at TEXT,
  finished_at TEXT,
  error_json TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_stage_id) REFERENCES stages(id)
);

CREATE TABLE IF NOT EXISTS candidates (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  parent_candidate_id TEXT,
  approach_family_id TEXT,
  title TEXT NOT NULL,
  approach TEXT NOT NULL,
  method TEXT,
  exploration_lens TEXT,
  originating_role TEXT,
  assumptions_json TEXT,
  advantages_json TEXT,
  weaknesses_json TEXT,
  risks_json TEXT,
  evidence_refs_json TEXT,
  tests_needed_json TEXT,
  novelty_assessment_json TEXT,
  evaluation_summary_json TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_candidate_id) REFERENCES candidates(id)
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  publisher TEXT,
  published_at TEXT,
  retrieved_at TEXT,
  excerpt TEXT,
  source_type TEXT,
  quality_notes TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  candidate_id TEXT,
  claim_text TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  confidence_rationale TEXT,
  evidence_refs_json TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS experiments (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  candidate_id TEXT,
  hypothesis TEXT NOT NULL,
  method TEXT,
  inputs_json TEXT,
  expected_result TEXT,
  actual_result TEXT,
  status TEXT NOT NULL,
  logs_ref TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS evaluations (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  evaluator_id TEXT NOT NULL,
  rubric_json TEXT,
  score_json TEXT,
  reasoning_summary TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  evidence_refs_json TEXT,
  alternatives_json TEXT,
  uncertainties_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS usage (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  stage_id TEXT,
  provider_id TEXT,
  model_id TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cached_tokens INTEGER,
  actual_cost REAL,
  estimated_cost REAL,
  cost_currency TEXT,
  recorded_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (stage_id) REFERENCES stages(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_session ON jobs(session_id);
CREATE INDEX IF NOT EXISTS idx_stages_job ON stages(job_id);
CREATE INDEX IF NOT EXISTS idx_candidates_job ON candidates(job_id);
CREATE INDEX IF NOT EXISTS idx_claims_job ON claims(job_id);
