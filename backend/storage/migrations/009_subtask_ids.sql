ALTER TABLE subtasks ADD COLUMN subtask_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_subtasks_job_subtask_id
  ON subtasks(job_id, subtask_id);
