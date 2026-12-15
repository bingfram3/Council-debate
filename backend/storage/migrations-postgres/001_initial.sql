CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Base tables with no foreign key dependencies
CREATE TABLE IF NOT EXISTS sessions (
  id UUID PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL,
  task_blueprint_json JSONB,
  final_output TEXT,
  settings_json JSONB
);

CREATE TABLE IF NOT EXISTS auth_sessions (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT 'council_user',
  csrf_token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS provider_profiles (
  id UUID PRIMARY KEY,
  provider_type TEXT NOT NULL,
  display_name TEXT NOT NULL,
  model_id TEXT NOT NULL,
  base_url TEXT,
  capability_snapshot_json JSONB,
  secret_reference TEXT,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS provider_secrets (
  reference TEXT PRIMARY KEY,
  secret TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS idempotency (
  route TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  state TEXT NOT NULL,
  status_code INTEGER,
  response_json TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (route, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_idempotency_created ON idempotency(created_at);

-- Tables that reference sessions
CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  budget_limit JSONB,
  usage_summary_json JSONB,
  error_summary TEXT
);

-- Tables that reference jobs
CREATE TABLE IF NOT EXISTS stages (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  parent_stage_id UUID REFERENCES stages(id),
  stage_type TEXT NOT NULL,
  status TEXT NOT NULL,
  assigned_role TEXT,
  provider_id UUID,
  model_id TEXT,
  input_json JSONB,
  output_json JSONB,
  started_at TIMESTAMPTZ,
  finished_at TIMESTAMPTZ,
  error_json JSONB,
  reason_json JSONB,
  diagnostics_json JSONB
);

CREATE TABLE IF NOT EXISTS candidates (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  parent_candidate_id UUID REFERENCES candidates(id),
  approach_family_id TEXT,
  idea_id UUID,
  principle TEXT,
  difference_from_known_approaches TEXT,
  feasibility TEXT,
  evidence_json JSONB,
  novelty_status TEXT NOT NULL DEFAULT 'hypothesis',
  title TEXT NOT NULL,
  approach TEXT NOT NULL,
  method TEXT,
  exploration_lens TEXT,
  originating_role TEXT,
  assumptions_json JSONB,
  advantages_json JSONB,
  weaknesses_json JSONB,
  risks_json JSONB,
  evidence_refs_json JSONB,
  tests_needed_json JSONB,
  novelty_assessment_json JSONB,
  evaluation_summary_json JSONB,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS sources (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT,
  publisher TEXT,
  published_at TIMESTAMPTZ,
  retrieved_at TIMESTAMPTZ,
  excerpt TEXT,
  source_type TEXT,
  quality_notes TEXT,
  relevance_score REAL,
  independence_group TEXT,
  source_hash TEXT,
  provider_id UUID,
  query_id UUID,
  retrieved_via TEXT,
  memory_only BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS claims (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES candidates(id) ON DELETE SET NULL,
  claim_text TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  confidence_rationale TEXT,
  evidence_refs_json JSONB,
  date_context TEXT,
  version_context TEXT,
  source_independence TEXT NOT NULL DEFAULT 'unknown',
  confidence_score REAL
);

CREATE TABLE IF NOT EXISTS experiments (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  candidate_id UUID REFERENCES candidates(id) ON DELETE SET NULL,
  hypothesis TEXT NOT NULL,
  method TEXT,
  inputs_json JSONB,
  expected_result TEXT,
  actual_result TEXT,
  status TEXT NOT NULL,
  logs_ref TEXT,
  pass_criteria TEXT,
  priority INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS evaluations (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  evaluator_id TEXT NOT NULL,
  rubric_json JSONB,
  score_json JSONB,
  reasoning_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS decisions (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  decision TEXT NOT NULL,
  reason TEXT,
  evidence_refs_json JSONB,
  alternatives_json JSONB,
  uncertainties_json JSONB,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS usage (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES stages(id) ON DELETE SET NULL,
  provider_id UUID,
  model_id TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  cached_tokens INTEGER,
  actual_cost REAL,
  estimated_cost REAL,
  cost_currency TEXT,
  recorded_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS exploration_runs (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  exploration_lens TEXT NOT NULL,
  approach_family_id TEXT,
  assigned_role TEXT,
  instructions_summary TEXT,
  result_candidate_ids_json JSONB,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS candidate_relationships (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  source_candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  target_candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  relationship_type TEXT NOT NULL,
  explanation TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS requirement_coverage (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  requirement_id TEXT NOT NULL,
  requirement_text TEXT NOT NULL,
  coverage_status TEXT NOT NULL,
  supporting_candidate_ids_json JSONB,
  evidence_refs_json JSONB,
  test_refs_json JSONB,
  gap_or_note TEXT
);

CREATE TABLE IF NOT EXISTS checkpoints (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  checkpoint_type TEXT NOT NULL,
  checkpoint_data_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS job_events (
  id BIGSERIAL PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_runs (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES stages(id) ON DELETE SET NULL,
  tool_name TEXT NOT NULL,
  permission_scope TEXT,
  input_summary_json JSONB,
  output_ref JSONB,
  status TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  error_summary TEXT
);

CREATE TABLE IF NOT EXISTS approvals (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES stages(id) ON DELETE SET NULL,
  action_summary TEXT NOT NULL,
  requested_permissions_json JSONB,
  status TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS subtasks (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  subtask_id TEXT,
  parent_task_id TEXT,
  parent_subtask_id UUID REFERENCES subtasks(id),
  description TEXT NOT NULL,
  dependencies_json JSONB NOT NULL,
  assigned_roles_json JSONB NOT NULL,
  status TEXT NOT NULL,
  acceptance_criteria_json JSONB NOT NULL,
  result_ref UUID,
  integration_status TEXT NOT NULL DEFAULT 'pending',
  priority INTEGER NOT NULL DEFAULT 5,
  criticality TEXT NOT NULL DEFAULT 'medium',
  created_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS benchmark_runs (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  benchmark_id TEXT NOT NULL,
  baseline_type TEXT NOT NULL,
  rubric_json JSONB NOT NULL,
  result_json JSONB NOT NULL,
  sample_size INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS research_queries (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  question_id TEXT,
  query TEXT NOT NULL,
  provider_id UUID,
  status TEXT NOT NULL,
  result_source_ids_json JSONB,
  error_summary TEXT,
  created_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS research_gaps (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  question_id TEXT,
  question TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  provider_ids_json JSONB,
  created_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS fact_check_runs (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES stages(id) ON DELETE SET NULL,
  status TEXT NOT NULL,
  source_count INTEGER NOT NULL DEFAULT 0,
  independent_source_count INTEGER NOT NULL DEFAULT 0,
  date_checks_json JSONB,
  version_checks_json JSONB,
  contradiction_count INTEGER NOT NULL DEFAULT 0,
  unresolved_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS claim_contradictions (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  claim_id UUID REFERENCES claims(id) ON DELETE SET NULL,
  conflicting_claim_id UUID REFERENCES claims(id) ON DELETE SET NULL,
  source_ids_json JSONB NOT NULL,
  explanation TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS unresolved_claims (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  claim_id UUID REFERENCES claims(id) ON DELETE SET NULL,
  question TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL,
  additional_query_json JSONB,
  created_at TIMESTAMPTZ NOT NULL,
  resolved_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS debate_rounds (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  round_number INTEGER NOT NULL,
  challenger_provider_id UUID,
  defender_provider_id UUID,
  challenge_json JSONB,
  defense_json JSONB,
  rebuttal_json JSONB,
  minority_report_json JSONB,
  unresolved_json JSONB,
  resolved_json JSONB,
  meaningful_objection_count INTEGER NOT NULL DEFAULT 0,
  stopping_reason TEXT,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS evaluator_runs (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  evaluator_provider_id UUID,
  evaluator_model_id TEXT,
  rubric_json JSONB NOT NULL,
  candidate_order_json JSONB NOT NULL,
  scores_json JSONB NOT NULL,
  disagreement_json JSONB,
  minority_report_json JSONB,
  acceptance_threshold REAL,
  selection_reason TEXT,
  independent BOOLEAN NOT NULL DEFAULT FALSE,
  limitation TEXT,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS quality_gates (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  overall_status TEXT NOT NULL,
  summary_json JSONB NOT NULL,
  details_json JSONB NOT NULL,
  issues_json JSONB NOT NULL,
  recommendations_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS regression_checks (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  benchmark_id TEXT NOT NULL,
  baseline_run_id UUID NOT NULL,
  current_score REAL NOT NULL,
  baseline_score REAL NOT NULL,
  delta REAL NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS role_assignments (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  primary_provider_id UUID NOT NULL,
  primary_model_id TEXT,
  provider_family TEXT,
  candidate_provider_ids_json JSONB NOT NULL,
  capabilities_json JSONB NOT NULL,
  schema_json JSONB,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS role_performance (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  role_id TEXT NOT NULL,
  provider_id UUID NOT NULL,
  stage_type TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  quality_score REAL,
  failure_code TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS failure_records (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  stage_id UUID REFERENCES stages(id) ON DELETE SET NULL,
  approach TEXT NOT NULL,
  failure TEXT NOT NULL,
  confirmed_cause TEXT,
  suspected_cause TEXT,
  lesson TEXT,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS improvements (
  id UUID PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  parent_candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
  criterion TEXT NOT NULL,
  change TEXT NOT NULL,
  before_score REAL,
  after_score REAL,
  evaluation_summary_json JSONB,
  created_at TIMESTAMPTZ NOT NULL
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_jobs_session ON jobs(session_id);
CREATE INDEX IF NOT EXISTS idx_stages_job ON stages(job_id);
CREATE INDEX IF NOT EXISTS idx_candidates_job ON candidates(job_id);
CREATE INDEX IF NOT EXISTS idx_claims_job ON claims(job_id);
CREATE INDEX IF NOT EXISTS idx_events_job_seq ON job_events(job_id, id);
CREATE INDEX IF NOT EXISTS idx_approvals_job ON approvals(job_id);
CREATE INDEX IF NOT EXISTS idx_tool_runs_job ON tool_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_job ON subtasks(job_id);
CREATE INDEX IF NOT EXISTS idx_benchmark_job ON benchmark_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_research_queries_job ON research_queries(job_id);
CREATE INDEX IF NOT EXISTS idx_research_gaps_job ON research_gaps(job_id);
CREATE INDEX IF NOT EXISTS idx_fact_check_runs_job ON fact_check_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_claim_contradictions_job ON claim_contradictions(job_id);
CREATE INDEX IF NOT EXISTS idx_unresolved_claims_job ON unresolved_claims(job_id);
CREATE INDEX IF NOT EXISTS idx_debate_rounds_job ON debate_rounds(job_id, round_number);
CREATE INDEX IF NOT EXISTS idx_evaluator_runs_job ON evaluator_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_sources_hash ON sources(job_id, source_hash);
CREATE INDEX IF NOT EXISTS idx_quality_gates_job ON quality_gates(job_id);
CREATE INDEX IF NOT EXISTS idx_regression_checks_job ON regression_checks(job_id);
CREATE INDEX IF NOT EXISTS idx_regression_checks_benchmark ON regression_checks(benchmark_id);
CREATE INDEX IF NOT EXISTS idx_role_assignments_job ON role_assignments(job_id);
CREATE INDEX IF NOT EXISTS idx_role_performance_job ON role_performance(job_id);
CREATE INDEX IF NOT EXISTS idx_failure_records_job ON failure_records(job_id);
CREATE INDEX IF NOT EXISTS idx_improvements_job ON improvements(job_id);
CREATE INDEX IF NOT EXISTS idx_improvements_candidate ON improvements(candidate_id);
CREATE INDEX IF NOT EXISTS idx_candidates_idea_id ON candidates(job_id, idea_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_job_subtask_id ON subtasks(job_id, subtask_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_dependencies ON subtasks(job_id, parent_subtask_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_job ON checkpoints(job_id);
CREATE INDEX IF NOT EXISTS idx_checkpoints_type ON checkpoints(checkpoint_type);
CREATE INDEX IF NOT EXISTS idx_events_job_seq ON job_events(job_id, id);
CREATE INDEX IF NOT EXISTS idx_approvals_job ON approvals(job_id);
CREATE INDEX IF NOT EXISTS idx_tool_runs_job ON tool_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_job ON subtasks(job_id);
CREATE INDEX IF NOT EXISTS idx_benchmark_job ON benchmark_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_research_queries_job ON research_queries(job_id);
CREATE INDEX IF NOT EXISTS idx_research_gaps_job ON research_gaps(job_id);
CREATE INDEX IF NOT EXISTS idx_fact_check_runs_job ON fact_check_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_claim_contradictions_job ON claim_contradictions(job_id);
CREATE INDEX IF NOT EXISTS idx_unresolved_claims_job ON unresolved_claims(job_id);
CREATE INDEX IF NOT EXISTS idx_debate_rounds_job ON debate_rounds(job_id, round_number);
CREATE INDEX IF NOT EXISTS idx_evaluator_runs_job ON evaluator_runs(job_id);
CREATE INDEX IF NOT EXISTS idx_sources_hash ON sources(job_id, source_hash);
CREATE INDEX IF NOT EXISTS idx_quality_gates_job ON quality_gates(job_id);
CREATE INDEX IF NOT EXISTS idx_regression_checks_job ON regression_checks(job_id);
CREATE INDEX IF NOT EXISTS idx_regression_checks_benchmark ON regression_checks(benchmark_id);
CREATE INDEX IF NOT EXISTS idx_role_assignments_job ON role_assignments(job_id);
CREATE INDEX IF NOT EXISTS idx_role_performance_job ON role_performance(job_id);
CREATE INDEX IF NOT EXISTS idx_failure_records_job ON failure_records(job_id);
CREATE INDEX IF NOT EXISTS idx_improvements_job ON improvements(job_id);
CREATE INDEX IF NOT EXISTS idx_improvements_candidate ON improvements(candidate_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_candidates_idea_id ON candidates(job_id, idea_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_subtasks_job_subtask_id ON subtasks(job_id, subtask_id);
CREATE INDEX IF NOT EXISTS idx_subtasks_dependencies ON subtasks(job_id, parent_subtask_id);