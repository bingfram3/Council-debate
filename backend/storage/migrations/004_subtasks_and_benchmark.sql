CREATE TABLE IF NOT EXISTS subtasks (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  parent_task_id TEXT,
  description TEXT NOT NULL,
  dependencies_json TEXT NOT NULL,
  assigned_roles_json TEXT NOT NULL,
  status TEXT NOT NULL,
  acceptance_criteria_json TEXT NOT NULL,
  result_ref TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS benchmark_runs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  benchmark_id TEXT NOT NULL,
  baseline_type TEXT NOT NULL,
  rubric_json TEXT NOT NULL,
  result_json TEXT NOT NULL,
  sample_size INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subtasks_job ON subtasks(job_id);
CREATE INDEX IF NOT EXISTS idx_benchmark_job ON benchmark_runs(job_id);
