ALTER TABLE experiments ADD COLUMN priority INTEGER NOT NULL DEFAULT 2;
ALTER TABLE experiments ADD COLUMN pass_criteria TEXT;

CREATE INDEX IF NOT EXISTS idx_experiments_job_priority ON experiments(job_id, priority);