CREATE TABLE IF NOT EXISTS quality_gates (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  overall_status TEXT NOT NULL,
  summary_json TEXT NOT NULL,
  details_json TEXT NOT NULL,
  issues_json TEXT NOT NULL,
  recommendations_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_quality_gates_job ON quality_gates(job_id);