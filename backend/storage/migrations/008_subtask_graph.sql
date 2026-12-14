ALTER TABLE subtasks ADD COLUMN parent_subtask_id TEXT;
ALTER TABLE subtasks ADD COLUMN priority INTEGER NOT NULL DEFAULT 5;
ALTER TABLE subtasks ADD COLUMN criticality TEXT NOT NULL DEFAULT 'medium';
ALTER TABLE subtasks ADD COLUMN integration_status TEXT NOT NULL DEFAULT 'pending';

CREATE INDEX IF NOT EXISTS idx_subtasks_dependencies ON subtasks(job_id, parent_subtask_id);
