ALTER TABLE debate_rounds ADD COLUMN resolved_json TEXT;

ALTER TABLE evaluator_runs ADD COLUMN independent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE evaluator_runs ADD COLUMN limitation TEXT;
