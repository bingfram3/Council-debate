CREATE TABLE IF NOT EXISTS improvements (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  parent_candidate_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  criterion TEXT NOT NULL,
  change TEXT NOT NULL,
  before_score REAL,
  after_score REAL,
  evaluation_summary_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
  FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_improvements_job ON improvements(job_id);
CREATE INDEX IF NOT EXISTS idx_improvements_candidate ON improvements(candidate_id);