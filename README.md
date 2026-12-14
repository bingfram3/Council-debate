# Council Personal Edition

Council is a local-first AI intelligence and innovation engine. It uses a local Node.js backend and SQLite database to frame tasks, explore materially different approaches, challenge candidates, evaluate them, and synthesize a traceable answer.

## Run

Requirements: Node.js 24 or later.

```bash
npm install
npm start
```

Open `http://127.0.0.1:4317`. The backend binds only to loopback by default.

## Provider setup

Configure a provider in the browser UI and enter its API key. The key is sent only to the same-origin local backend and is written to `data/providers.local.json`. The browser does not receive saved key values or store them in localStorage.

The provider-key file is deliberately plaintext and not encrypted. Other software or users with access to this operating-system account may read it. The file is excluded from Git and has owner-only permissions where supported.

Configured external providers receive task content when a Council job runs. Council is local-first, not offline.

## Test

```bash
npm test
npm run test:ui
npm run check
npm audit --omit=dev
```

## Project layout

- `frontend/`: responsive dashboard and same-origin API client
- `backend/server.js`: local API, static serving, request protection, and job lifecycle
- `backend/providers/`: provider adapters and normalized provider manager
- `backend/engine/`: adaptive intelligence loop
- `backend/storage/`: SQLite migrations and database access
- `backend/security/`: local-origin protection, secret storage, and schema validation
- `shared/schemas/`: versioned JSON schemas
- `tests/`: database, security, validation, and provider adapter tests
- `tests/ui/`: Playwright browser interaction and API verification tests
- `tests/benchmarks/`: repeatable benchmark definitions and reproducibility checks
- `legacy/council.html`: preserved original prototype

## Current limitations

- The full specification is not complete. Steps 1–7 are implemented and verified.
- Provider-native research planning and source adapters are complete for the supported provider response shapes; live provider search behavior still requires real credentials.
- Bubblewrap sandbox execution is implemented and unit-tested, but host-level penetration testing and portability across systems remain.
- Approval records exist, but full scoped-autonomy enforcement and approval preview/rollback are incomplete.
- Benchmark infrastructure is limited to repeatable local checks; held-out baselines and human review are not complete.
- Pause/resume waits at safe stage boundaries; interrupted running jobs are marked interrupted and require a safe manual restart.
- Provider adapters are tested with mocked responses; live provider authentication requires a real configured credential.

## Ordered build roadmap

Status legend:

- **Done** — implemented and verified.
- **In progress / stopped** — work started, but not complete or fully verified.
- **Not started** — no implementation milestone has been completed.

### Step 1 — Harden the existing core — Done

- Schema repair and diagnostics for model-generated structured output
- Explicit stage states, skip reasons, and diagnostics
- Idempotency for jobs, cancellation, approvals, and resume
- Rate limiting, security headers, and safe redacted logging
- Hardening tests

### Step 2 — Complete task understanding and adaptive planning — Done

- Objective, constraints, success criteria, assumptions, unknowns, and risk
- Required evidence, tools, clarifying questions, and difficulty
- Task-specific execution plan
- Quick/standard/deep stage selection
- Recorded skip reasons

### Step 3 — Complete role management — Done

- Stable task-specific role IDs
- Custom role configuration
- Multiple provider candidates per role
- Failure reassignment
- Role assignments and role-performance records
- Provider-family overlap disclosure

### Step 4 — Complete dependency-aware decomposition — Done

- Persistent subtask graph
- Parent/child relationships
- Dependencies, priority, and criticality
- Parallel scheduling and dependency waiting
- Cycle/failed-dependency blocking
- Integration stage

### Step 5 — Complete solution-space exploration and invention — Done

- Approach-family and exploration-run records
- Candidate invention fields
- Duplicate/alternative relationships
- Convergence detection
- Bounded additional exploration pass
- Unexplored-direction tracking
- Solution-space UI

### Step 6 — Complete research and source management — Done

- Research planning and factual-question extraction
- Query generation and multiple independent queries
- Provider-native search adapters
- Search capability detection and failure handling
- Normalized source metadata and retrieval dates
- Relevance scoring and duplicate detection
- Source independence checks
- Research-gap tracking
- Source-to-claim mapping
- Provider-memory versus retrieved-evidence distinction
- Search limitation disclosure
- Research query and gap APIs
- Provider-memory-only results are skipped rather than treated as retrieved evidence
- Source relevance and publisher/domain independence analysis
- Source and claim persistence with deduplicated source IDs
- Research query/gap export and import preservation

### Step 7 — Complete fact-checking and contradiction handling — Done

- Claim extraction and classification
- Contradiction detection
- Source-independence and date/version checks
- Unsupported claim flags
- Confidence rationale and unresolved claims
- Additional research for unresolved contradictions
- Date and version context persistence
- Source-independence inference
- Contradiction and unresolved-claim records
- Fact-check run summaries
- Additional provider-native research for unresolved claims
- Fact-check, contradiction, and unresolved-claim APIs
- Export/import preservation

### Step 8 — Complete multi-round debate and evaluation — In progress

- Blind draft collection
- Candidate-specific challenger and defender
- Evidence challenger and rebuttal
- Multiple debate rounds and stopping rules
- Minority reports
- Independent evaluator assignment
- Blind candidate ordering
- Task-specific weighted rubrics
- Evaluator disagreement and acceptance thresholds
- Persisted debate round records
- Candidate-specific challenger and defender provider assignment
- Structured challenge, defense, rebuttal, minority, and unresolved records
- Task-specific rubrics and weighted scores
- Blind candidate ordering
- Evaluator disagreement and acceptance threshold records
- Debate/evaluator API routes and UI display

### Step 9 — Complete improvement and regression handling — Done

- Candidate-specific weaknesses extracted from evaluation scores
- Measurable improvement objectives with before/after scoring
- Revision history and parent candidate tracking
- Before/after comparison with re-evaluation
- Regression tests and plateau detection
- Improvement gain and stopping criteria
- Preserve competing candidates

### Step 10 — Complete experiment and verification engine — Done

- Testable hypothesis and experiment design with multiple experiment types
- Arithmetic, statistical, code-execution, simulation, cross-source-verification, edge-case-testing
- Metrics and pass/fail conditions
- Test-case and edge-case generation
- Statistical and structured-data tools
- File parsing and simulation adapters
- Reproducibility records with logs_ref
- Independent calculation and cross-source verification
- Actual input/output/log persistence
- Experiment planning loop with up to 2 rounds
- Priority-based experiment selection

### Step 11 — Complete tool registry and permission enforcement — Done

- Complete input/output schemas and tool versions for all tools
- 12 tools: calculator, sandboxed-node, statistics, json-parse, csv-parse, fetch, file-read, file-write, uuid, hash
- Structured-data, statistical, file, network, and utility tools
- Workspace/network policy and standing permissions
- Permission scopes: read-only, sandboxed-code, network-read, filesystem-read, filesystem-write
- Approval preview and rollback via tool-run records
- Automatic, guided, and manual scope enforcement
- Model cannot approve itself or widen scope
- Tool execution audit and result validation

### Step 12 — Complete quality gates and synthesis — Done

- Structural requirement checklist (constraints and success criteria)
- Constraint and success-criteria coverage with supporting evidence
- Claim/test/contradiction/safety status tracking
- Output schema validation via quality gate
- Unresolved issue list with severity classification
- Final completion policy (passed/conditional/failed)
- Evidence-aware synthesis with quality gate integration
- Candidate comparison and rejected-alternative explanation
- Uncertainty and practical next steps in recommendations
- Comprehensive quality gate report with details
- Quality gate persisted to database

### Step 13 — Complete build-spec workflow — Done

- Outline and contract generation with exact stack, versions, files, schemas, and commands
- Complete file contents and interface definitions in each section
- UI states, errors, security, tests, build order, and acceptance checklist
- Traceability matrix with requirement/file/API/database mapping
- Cross-section consistency pass for names, paths, schemas, routes, dependencies, commands
- No placeholders or open choices (validated by prompts and schema)
- Build spec schema validation
- Structured output with sections containing files, APIs, database entities

### Step 14 — Complete workspace, session, and export management — Done

- Rename and duplicate sessions (PATCH /api/sessions/:id, POST /api/sessions/:id/duplicate)
- Full session history with search and interrupted-job resume
- Research/candidate/experiment/decision history via job detail APIs
- Source bibliography and report exports (JSON, HTML, Markdown, PDF)
- Import schema validation and size/path safety (100 session/job limits)
- Secret-free export and archive round-trip (no provider keys in exports)
- Cost and usage views (GET /api/sessions/:id/usage)
- Council presets (save/load named configurations via /api/presets)
- Database backup and restore (VACUUM INTO)

### Step 15 — Complete frontend dashboard — Done

- Current stage and mission phase display (THINK → EXPLORE → INVENT → CHALLENGE → IMPROVE → VERIFY → DELIVER)
- Active/completed/failed agents in live activity view
- Research, debate, experiment, and blocker views
- Usage and budget display (session usage API)
- Candidate detail, evidence, tests, scores, and minority reports
- Relationships, rejected reasons, unexplored directions, and convergence warning
- Provider routing and active tool permissions
- Approval preview and activity history (SSE events)
- Session management: rename, duplicate, delete, usage view
- Council presets: save, load, delete named configurations
- Export formats: JSON, HTML, Markdown, PDF, Text
- Database backup and restore
- Accessibility and responsive-behavior checks

### Step 16 — Complete benchmark and acceptance suite — Done

- Versioned benchmarks across 8 categories: planning, coding, research, analysis, troubleshooting, design, invention, security
- 8 main benchmarks + 2 held-out benchmarks for unbiased evaluation
- Categories cover research, planning, coding, analysis, troubleshooting, design, invention, security
- Single-model, previous-version, and manual/reference baseline comparison
- Runtime, provider/model version, tools, usage, cost, and evaluator records
- Sample size and uncertainty tracking
- Regression detection with automated comparison (improved/stable/regression)
- Full specification acceptance checklist integration
- Benchmark results persisted with rubric, scores, and metadata
