CREATE TABLE IF NOT EXISTS failure_records (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  stage_id TEXT,
  approach TEXT NOT NULL,
  failure TEXT NOT NULL,
  confirmed_cause TEXT,
  suspected_cause TEXT,
  lesson TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (stage_id) REFERENCES stages(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_failure_records_job ON failure_records(job_id);
