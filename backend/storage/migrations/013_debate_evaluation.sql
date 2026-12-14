CREATE TABLE IF NOT EXISTS debate_rounds (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  round_number INTEGER NOT NULL,
  challenger_provider_id TEXT,
  defender_provider_id TEXT,
  challenge_json TEXT,
  defense_json TEXT,
  rebuttal_json TEXT,
  minority_report_json TEXT,
  unresolved_json TEXT,
  meaningful_objection_count INTEGER NOT NULL DEFAULT 0,
  stopping_reason TEXT,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS evaluator_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  evaluator_provider_id TEXT,
  evaluator_model_id TEXT,
  rubric_json TEXT NOT NULL,
  candidate_order_json TEXT NOT NULL,
  scores_json TEXT NOT NULL,
  disagreement_json TEXT,
  minority_report_json TEXT,
  acceptance_threshold REAL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_debate_rounds_job ON debate_rounds(job_id, round_number);
CREATE INDEX IF NOT EXISTS idx_evaluator_runs_job ON evaluator_runs(job_id);
