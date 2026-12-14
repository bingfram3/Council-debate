CREATE TABLE IF NOT EXISTS regression_checks (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  benchmark_id TEXT NOT NULL,
  baseline_run_id TEXT NOT NULL,
  current_score REAL NOT NULL,
  baseline_score REAL NOT NULL,
  delta REAL NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_regression_checks_job ON regression_checks(job_id);
CREATE INDEX IF NOT EXISTS idx_regression_checks_benchmark ON regression_checks(benchmark_id);