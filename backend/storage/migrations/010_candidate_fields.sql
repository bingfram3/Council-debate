ALTER TABLE candidates ADD COLUMN idea_id TEXT;
ALTER TABLE candidates ADD COLUMN principle TEXT;
ALTER TABLE candidates ADD COLUMN difference_from_known_approaches TEXT;
ALTER TABLE candidates ADD COLUMN feasibility TEXT;
ALTER TABLE candidates ADD COLUMN evidence_json TEXT;
ALTER TABLE candidates ADD COLUMN novelty_status TEXT NOT NULL DEFAULT 'hypothesis';

CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_idea_id ON candidates(job_id, idea_id);
