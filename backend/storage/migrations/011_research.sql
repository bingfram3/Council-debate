ALTER TABLE sources ADD COLUMN relevance_score REAL;
ALTER TABLE sources ADD COLUMN independence_group TEXT;
ALTER TABLE sources ADD COLUMN source_hash TEXT;
ALTER TABLE sources ADD COLUMN provider_id TEXT;
ALTER TABLE sources ADD COLUMN query_id TEXT;
ALTER TABLE sources ADD COLUMN retrieved_via TEXT;
ALTER TABLE sources ADD COLUMN memory_only INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS research_queries (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  question_id TEXT,
  query TEXT NOT NULL,
  provider_id TEXT,
  status TEXT NOT NULL,
  result_source_ids_json TEXT,
  error_summary TEXT,
  created_at TEXT NOT NULL,
  finished_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS research_gaps (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  question_id TEXT,
  question TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  provider_ids_json TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_research_queries_job ON research_queries(job_id);
CREATE INDEX IF NOT EXISTS idx_research_gaps_job ON research_gaps(job_id);
CREATE INDEX IF NOT EXISTS idx_sources_hash ON sources(job_id, source_hash);
