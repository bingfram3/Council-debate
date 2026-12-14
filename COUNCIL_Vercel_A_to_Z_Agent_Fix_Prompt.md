# COUNCIL — A-to-Z Vercel Deployment Repair & Completion Prompt

**Purpose:** Fix the existing COUNCIL repository step by step so the same application can run reliably as a private Vercel deployment, without requiring the user's computer or a local server to be running.

**Repository:** https://github.com/bingfram3/Council-debate  
**Working branch at the time this prompt was prepared:** `main`  
**Latest reviewed commit:** `5a3c61fa228092db1e80ed9f405afe592054447b` (December 14, 2026)  
**Instruction:** Work in the existing repository. Do not create a second COUNCIL application, a parallel product edition, or an unnecessary rewrite.

---

# MASTER INSTRUCTIONS — READ BEFORE CODING

You are the senior full-stack, backend, database, cloud deployment, reliability, and application-security engineer responsible for making the existing COUNCIL project genuinely Vercel-deployable.

Your job is to **inspect, repair, test, and document the actual code**. Do not merely produce another audit, a proposed plan, or a list of recommendations. Carry out the work in ordered phases, make the necessary repository changes, and verify each phase before moving to the next.

## Non-negotiable product rules

1. **Preserve COUNCIL.** Keep its mission, existing dashboard, provider integrations, intelligence engine, tools, workflows, schemas, history, exports, and useful local-development workflow.
2. **Change the deployment infrastructure, not the product identity.** Do not rewrite the intelligence engine or UI just because a cloud deployment is being added.
3. **Keep one codebase.** Support local development and Vercel deployment from the same repository. Avoid duplicate implementations that drift apart.
4. **Do not silently remove features.** If a feature genuinely cannot run on Vercel, implement a compatible equivalent. If safe cloud execution cannot be provided, disable only that specific capability with a clear explanation rather than pretending it works.
5. **No fake completion.** A successful syntax check is not a successful database integration test. A passing mocked provider test is not a live provider test. A successful build is not a successful deployment.
6. **Verify current platform behavior.** Before relying on Vercel runtime names, Fastify entrypoint rules, function duration, Cron, Workflows, Queues, Sandbox, filesystem, authentication, or plan limits, consult current official Vercel documentation. Do not rely on old blog posts or assumptions. Record the documentation links and access date in the deployment guide.
7. **Do not invent infrastructure access.** You may modify repository code and documentation. Do not claim to have created a Vercel project, database, secret, domain, GitHub setting, or production deployment unless you actually did so with authorized access.
8. **Do not expose secrets.** Never print, commit, return, or log API keys, database credentials, auth tokens, encryption keys, or cron secrets. Redact them from test output and diagnostics.
9. **Do not deploy broken code to production.** Use a dedicated working branch and a Vercel Preview deployment first. Do not merge to `main`, promote to production, change repository visibility, or alter account/project security settings without the user's explicit authorization.
10. **Do not stop after discovering problems.** Continue through all feasible phases. If blocked by missing credentials, paid-plan capabilities, external account access, or a required user decision, complete every independent code task and give the user a precise list of what remains.

## Required workflow

- Start by fetching the latest repository state and checking the exact branch and commit. The repository may have changed since this prompt was written.
- Create a new working branch, for example `fix/vercel-cloud-deployment`.
- Inspect the existing code before changing it. Trace each API route, database call, provider-secret path, job lifecycle, tool execution path, static asset path, and export/import path.
- Work in the milestones below in order. Each milestone has a gate. Do not proceed past a failed gate until it is fixed or explicitly recorded as blocked.
- Prefer small, reviewable commits. Never make destructive history rewrites.
- Maintain a running `DEPLOYMENT_REPAIR_REPORT.md` with completed changes, test commands, actual results, blockers, and decisions.
- Keep the repository's existing coding style where practical.

---

# PART A — BASELINE, REPOSITORY AUDIT, AND CHANGE CONTROL

## A1. Establish the real baseline

1. Fetch the latest `main` and inspect its current commit, tree, package lock, README, deployment docs, and tests.
2. Record the current commit SHA and working branch.
3. Identify whether changes have appeared since the reviewed commit above.
4. Run the existing commands before editing:
   - `npm ci`
   - `npm test`
   - `npm run check`
   - `npm run test:ui` where the environment supports it
   - `npm audit --omit=dev`
5. Capture the real output. Do not repeat the previous commit's claim that 31 tests pass unless you independently observe that result.
6. Establish the current local app behavior and baseline feature coverage.

## A2. Inventory the architecture

Inspect at minimum:

- `package.json` and `package-lock.json`
- `vercel.json`
- `VERCEL_DEPLOYMENT.md` and `.env.example`
- `backend/server.js`
- `backend/vercel-entry.js`
- `backend/storage/database.js`
- `backend/storage/database-postgres.js`
- all SQLite migrations under `backend/storage/migrations/`
- the PostgreSQL migration(s) under `backend/storage/migrations-postgres/`
- `backend/engine/intelligence-loop.js`
- `backend/engine/job-queue-processor.js`
- `backend/api/cron/process-jobs.js`
- `backend/providers/provider-manager.js`
- `backend/security/secrets.js`, `auth.js`, `local-access.js`, rate limiting, validation, idempotency, and safe logging
- `backend/tools/` including sandbox and file/network tools
- `frontend/index.html`, `frontend/js/api-client.js`, all other frontend JS, and static assets
- backup/restore, import/export, PDF, and SSE/event endpoints
- all unit, integration, benchmark, and Playwright tests

Build a route and dependency map. Identify shared modules used by both local and Vercel entrypoints. Do not assume a file exists at a path merely because documentation names it.

## A3. Preserve feature parity

Create a feature-parity checklist covering all current COUNCIL capabilities, including task understanding, planning, roles, decomposition, exploration, research, sources, fact checking, debate, minority reports, evaluation, improvement, experiments, tools, permissions, approvals, quality gates, synthesis, sessions, history, usage, benchmarks, exports, import, and dashboard behavior.

Compare the local and Vercel entrypoints route-by-route. The cloud implementation must not quietly omit routes or use stale copies of local code.

**Gate A:** Baseline results, source inventory, route map, and feature-parity checklist are recorded. No code change has been assumed complete merely because a commit message says so.

---

# PART B — MAKE THE DATABASE LAYER CORRECT BEFORE ANY CLOUD JOB WORK

This is the highest-priority engineering task. The current PostgreSQL adapter is not a drop-in replacement for the current synchronous SQLite API.

## B1. Resolve the synchronous/asynchronous mismatch

The SQLite application uses patterns such as:

```js
const job = db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
```

The current PostgreSQL adapter implements `.get()`, `.all()`, `.run()`, and `.exec()` asynchronously, returning Promises. The Vercel code and intelligence engine still contain synchronous call sites. The reviewed Vercel entrypoint alone had approximately 110 database call locations without `await`.

Required work:

1. Choose and document one consistent database contract. PostgreSQL access must be asynchronous.
2. Prefer a single shared repository/data-access interface used by both local SQLite and cloud PostgreSQL. Adapt SQLite to that interface so local mode remains functional.
3. Convert every dependent helper, route handler, engine stage, tool, benchmark, import/export operation, and job processor to await database operations correctly.
4. Propagate `async` through callers. Do not put `await` in one isolated layer while returning unresolved Promises to callers.
5. Search the entire repository for `.prepare(...).get/all/run`, `.exec`, and other database calls. Review each call, including calls inside loops, callbacks, `Promise.all`, event handlers, and helper functions.
6. Do not use a misleading adapter that returns Promises while pretending to be synchronous.
7. Add lint/static checks or tests that detect forgotten awaits where practical.

## B2. Fix PostgreSQL SQL dialect compatibility

The existing application was written against SQLite. PostgreSQL requires more than changing the driver.

1. Audit every SQL statement across the entire project.
2. Replace SQLite `?` placeholders with PostgreSQL `$1`, `$2`, etc. using a correct query builder or explicit parameterized SQL. Do not use fragile global string substitution that can corrupt question marks inside SQL strings or operators.
3. Audit and replace incompatible SQLite syntax, including as applicable:
   - `INSERT OR IGNORE`
   - `INSERT OR REPLACE`
   - SQLite-specific conflict handling
   - `PRAGMA`
   - `VACUUM INTO`
   - `ATTACH DATABASE`
   - SQLite JSON functions/operators
   - SQLite date/time functions
   - SQLite-specific transaction modes
   - double-quoted string literals that PostgreSQL interprets as identifiers
4. Use PostgreSQL-safe parameterization for every user-supplied value. Never interpolate user input into SQL.
5. Audit `LIKE` queries, booleans, UUIDs, numeric types, timestamps, JSON/JSONB, generated IDs, and conflict targets.
6. Decide consistently how JSONB values are handled. `pg` returns JSONB as JavaScript objects, whereas current code sometimes expects JSON strings and calls `JSON.parse`. Update parsing/serialization consistently; do not double-parse objects or double-encode JSON.
7. Verify every existing query against the actual PostgreSQL schema.

## B3. Fix transactions and connection pooling

The reviewed adapter obtains a new pool client for each database method. Its migration code issues `BEGIN`, migration SQL, and `COMMIT` through separate `db.exec()` calls that can use different connections. That does not create one valid transaction.

Required work:

1. Implement a transaction API that checks out one client and uses that same client for `BEGIN`, all statements, `COMMIT`, and `ROLLBACK`.
2. Release clients in `finally` blocks.
3. Add transaction tests that prove a failure rolls back all changes.
4. Configure pool size and timeouts for Vercel concurrency and the selected hosted database. Avoid opening a new pool for every request if a module-level reusable pool is appropriate for the runtime.
5. Handle connection errors and pool shutdown without terminating a shared pool after each request.
6. Use the provider's recommended pooled/transaction connection URL where appropriate. Keep credentials out of logs.

## B4. Make initialization and migrations deterministic

1. Change database initialization to an awaited async operation, such as `await openDatabase(...)` or an equivalent initialization promise.
2. Await schema creation and all migrations before any request uses the database.
3. Make startup initialization safe under concurrent cold starts. Use a database-level advisory lock or another reliable migration lock so two instances cannot apply the same migration simultaneously.
4. Do not call `mkdirSync` to create a migration directory in a deployed read-only function filesystem. Read migration files from the deployed bundle; fail clearly if they are absent.
5. Apply each migration transactionally using the same client.
6. Make migrations versioned, ordered, idempotent where appropriate, and safe to retry after a crash.
7. Compare the PostgreSQL schema with the complete current SQLite schema and all migrations, not just a table count. Compare every table, column, nullability, default, primary key, foreign key, unique constraint, index, and relevant check constraint.
8. Confirm that provider profiles, sessions, jobs, stages, candidates, sources, claims, experiments, evaluations, decisions, usage, exploration records, relationships, requirement coverage, events, tool runs, approvals, subtasks, benchmarks, research, fact checking, debate, quality gates, regression checks, roles, failure records, and improvements are represented correctly.
9. Write automated schema parity tests.

## B5. Test the data layer against real PostgreSQL

1. Add a dedicated PostgreSQL integration test suite. Use an ephemeral test database or an explicitly configured test database; never run tests against production data.
2. Test migrations from an empty database.
3. Test all important CRUD operations and every repository method.
4. Test transactions, rollback, concurrent requests, idempotency, foreign keys, JSONB round trips, and date/time round trips.
5. Test every route's query paths with PostgreSQL.
6. Test database reconnection and pool exhaustion behavior.

**Gate B:** Both local SQLite mode and PostgreSQL mode pass their own test suites using the same application-level database contract. No cloud feature work may be declared ready while application code still treats asynchronous query results as synchronous rows or arrays.

---

# PART C — VERCEL FASTIFY ENTRYPOINT, FUNCTION ROUTING, AND STATIC FRONTEND

## C1. Use a documented Vercel Fastify integration

1. Read the current official Vercel Fastify documentation and current Node.js Function documentation.
2. Decide whether to use Vercel's documented Fastify entrypoint detection or explicit function routing. Do not keep a custom entrypoint solely because it was added in the previous commit.
3. Ensure Fastify is initialized once per warm function instance where appropriate, all plugins are ready before handling requests, and the request/response lifecycle is correctly integrated with Vercel.
4. Do not call `app.listen()` in a serverless function unless the current documented integration explicitly requires it.
5. Do not assume that `module.exports = app` alone is a valid Node.js Function handler. Verify against official Vercel documentation and a real preview deployment.
6. If Vercel requires a specific exported handler signature, implement that signature and test it.
7. Keep shared route registration in one module so `backend/server.js` and the Vercel deployment do not drift.

## C2. Fix Vercel routing

The reviewed `vercel.json` placed a broad `/api/(.*)` route before a specific cron route, risking the cron route being captured by the broad route.

1. Fix route ordering so `/api/cron/process-jobs` is matched by the intended cron handler before any catch-all API route, or use a simpler Vercel-supported layout that removes the ambiguity.
2. Verify every API route, `OPTIONS` behavior if relevant, `/api/health`, and the cron endpoint against the actual preview deployment.
3. Ensure all static assets resolve correctly: HTML, CSS, JavaScript, icons, fonts, and downloads.
4. Prefer Vercel's supported static output/routing approach. Do not send a request for a missing asset to the HTML page accidentally.
5. Configure caching safely: immutable caching only for fingerprinted static assets; no-store for private API responses and sensitive exports.
6. Keep the browser API client same-origin using relative URLs.
7. Confirm that direct navigation, refreshes, and deep links work.

## C3. Remove stale local placeholders from production HTML

The reviewed `frontend/index.html` contains:

```html
<meta name="council-token" content="{{REQUEST_TOKEN}}">
```

The Vercel entrypoint did not show a matching production-time token injection path.

1. Remove the unresolved `{{REQUEST_TOKEN}}` placeholder from the deployed HTML.
2. Do not inject an authentication secret into a public static HTML file or client JavaScript bundle.
3. Implement a deliberate production authentication flow described in Part F.
4. Keep the local-only token mechanism separate from the production access mechanism.
5. Update labels and helper text that say “local service” or refer to `providers.local.json` where those statements are no longer true in a Vercel deployment.

## C4. Preserve useful local mode

1. `npm start` must still start local COUNCIL using the local configuration and supported database.
2. `vercel dev` should work where supported by the chosen project structure.
3. Local and cloud mode must not accidentally use each other's secrets, database URLs, file paths, or auth rules.
4. Add clear startup diagnostics that identify the active mode without printing secret values.

**Gate C:** A Vercel Preview build serves the real UI and all assets; Fastify API requests work through the documented handler; no local token placeholder or localhost dependency remains in the production browser path.

---

# PART D — DURABLE BACKGROUND JOB EXECUTION

This is essential. COUNCIL tasks can take longer than a single short HTTP request, and Vercel may terminate a function when its configured duration expires.

## D1. Remove fire-and-forget request execution

The reviewed Vercel `POST /api/jobs` route creates a job and then calls:

```js
Promise.resolve(runIntelligenceLoop(...)).catch(...);
```

Do not rely on that work continuing after the HTTP response returns.

1. Make job submission validate and persist a queued job, then return the job/session IDs.
2. Have a durable worker/workflow system claim and execute the queued job.
3. Do not use an in-memory Promise as the source of truth for background execution.
4. Use the current supported Vercel workflow/queue capabilities if they are available for the project's plan and are a good fit. Otherwise use a persistent PostgreSQL queue with robust invocation/worker dispatch. Verify the actual current product and plan limits first.
5. Keep external infrastructure minimal. Do not add Redis, Kubernetes, or a hosted always-on server unless required and justified.

## D2. Implement safe durable job claiming

1. Make queued jobs discoverable by the worker. The current queue code searches selected active statuses but does not correctly handle newly queued work.
2. Implement atomic claiming with a lease/lock and worker ID. PostgreSQL `FOR UPDATE SKIP LOCKED` or an equivalent safe atomic-claim mechanism is acceptable.
3. Store `claimed_at`, `lease_expires_at`, attempt count, last heartbeat, worker identity, and failure details as appropriate.
4. Prevent two workers from executing the same job simultaneously.
5. Make lease expiry and retry behavior explicit. Do not mistake a legitimately active job for a crashed job.
6. Limit how many jobs one invocation claims and how long it spends processing them.
7. Add backoff, retry caps, permanent-failure handling, and a dead-letter/error state where appropriate.
8. Make idempotency apply to queue dispatch and every checkpointed stage, not just the initial `POST /api/jobs` request.

## D3. Checkpoint the intelligence process

1. Inspect the current `resume` behavior in `backend/engine/intelligence-loop.js` before changing it.
2. Ensure each completed stage, output, tool run, event, and state transition is committed durably before the next stage starts.
3. A restarted worker must resume from the last valid completed checkpoint, not repeat expensive successful work blindly or skip required work.
4. Ensure provider calls and side effects are idempotent or have deduplication keys.
5. Store enough information to reconstruct the next action from PostgreSQL alone. Do not depend on a previous function's local variables.
6. Set a per-invocation deadline with a safety margin before Vercel's actual configured maximum. Persist state and exit cleanly before the deadline.
7. Configure `maxDuration` according to the actual Vercel plan/runtime. Do not leave an arbitrary 60-second setting without checking current limits and Fluid Compute status. Do not assume a Hobby plan supports Pro-only limits or beta features.
8. Resume on a later durable invocation if a job cannot finish within one invocation.

## D4. Make pause, resume, and cancellation persistent

1. Current `AbortController`, pause state, and maps are in memory and will not survive a new serverless instance.
2. Persist pause/cancel requests in the database.
3. Have workers check those persisted flags at safe stage boundaries and between tool/provider operations.
4. Ensure cancellation cannot accidentally be reset by another worker.
5. Make pause/resume work when a different function instance handles the next request.
6. Record auditable events for request, acknowledgment, and final state.

## D5. Correct the cron implementation

The reviewed `backend/api/cron/process-jobs.js` has relative import paths that do not match the actual files. For example, the queue processor resides under `backend/engine/`, the database adapter under `backend/storage/`, and provider manager under `backend/providers/`.

1. Correct every import based on actual repository paths.
2. Correct repository-root/path resolution; the existing `path.resolve(__dirname, '..')` from `backend/api/cron/` resolves to the wrong directory for the intended project root.
3. Authenticate cron invocations using the documented Vercel Cron `CRON_SECRET` mechanism and constant-time comparison where appropriate.
4. Return structured counts/statuses, not a Promise or undefined value presented as a result.
5. Ensure the worker can find `queued` work and safely claim it.
6. Ensure one worker failure does not prevent unrelated jobs from being processed.
7. Do not create or write durable files to the Vercel deployment filesystem.
8. Test cron routing, auth failure, queue-empty behavior, one queued job, multiple jobs, expired leases, concurrency, and max-duration handling.
9. Avoid relying on a five-minute cron schedule as the only mechanism for prompt job dispatch if it makes the product feel stalled. Choose the correct current-supported event/queue/workflow trigger and retain a scheduled recovery sweep if useful.

## D6. Preserve live progress

1. Inspect the existing SSE event endpoint and frontend use.
2. Keep SSE if it works correctly on Vercel and within the function's limits; otherwise implement robust polling or another supported streaming mechanism.
3. Persist all events in PostgreSQL so a reconnecting browser can catch up from its last event ID.
4. Ensure reconnect, refresh, sleep/wake, and mobile network changes do not lose the job state.
5. Do not rely on process-local event arrays or maps.

**Gate D:** Submit multiple jobs, safely execute them from independent worker invocations, pause/cancel/resume across instances, force a worker interruption, and demonstrate that the job recovers from its durable checkpoint without duplicate execution or lost results.

---

# PART E — PROVIDER KEYS, SECRETS, FILES, AND PERSISTENT DATA

## E1. Remove production reliance on `providers.local.json`

The reviewed `backend/security/secrets.js` still falls back to filesystem JSON storage. That is acceptable only for local mode, not as durable Vercel storage.

1. Keep the existing local plaintext provider file only for local development if desired.
2. In Vercel mode, provider keys entered through the UI must persist reliably across instances and redeployments.
3. Use a server-only persistent secret store. A PostgreSQL `provider_secrets` table with authenticated encryption at rest using a secret key held only in Vercel environment variables is an acceptable approach; a suitable managed secret store is also acceptable.
4. Do not store raw provider keys in ordinary provider profile JSON, session settings, job records, exports, logs, or frontend responses.
5. Preserve dynamic add/edit/remove/test provider behavior in the existing UI.
6. Define safe environment-variable override semantics. Do not silently attempt to overwrite a Vercel environment variable from a runtime UI request.
7. Correct the documentation's environment variable examples so the key reference format exactly matches the code's actual reference format.
8. Implement a safe `forget all keys` action for cloud storage; do not try to mutate `process.env` or write to the deployment filesystem and claim that all secrets were removed.
9. Make secret encryption key rotation and missing-key recovery behavior explicit.
10. Never log secret values, even on provider failures.

## E2. Audit all filesystem assumptions

Vercel Functions have a read-only deployment filesystem with a temporary writable `/tmp` area. `/tmp` is ephemeral and must not be used as durable storage.

Inspect every `fs.readFile`, `writeFile`, `mkdir`, `rename`, `rm`, `mkdtemp`, file handle, export, import, backup, restore, and file tool.

1. Separate immutable bundled assets from runtime user data.
2. Use PostgreSQL for structured durable state.
3. Use object storage (for example, Vercel Blob or another suitable durable object store) for user files, generated artifacts, and larger backups when required.
4. Use `/tmp` only for short-lived scratch work and clean it up reliably.
5. Ensure file names and paths are normalized and cannot escape the allowed workspace.
6. Preserve file-read/file-write tool semantics using a per-job or per-session durable workspace. If a durable workspace cannot be provided, make the limitation explicit and do not report a successful write that will disappear.
7. Check maximum upload/download sizes and streaming behavior.

## E3. Replace SQLite-only backup/restore

The reviewed Vercel entrypoint still contains SQLite-specific operations such as `VACUUM INTO`, `ATTACH DATABASE`, `PRAGMA`, and SQLite transaction commands.

1. Do not run these against PostgreSQL.
2. Implement a versioned logical backup format that exports all required application records, schema version, metadata, settings, sessions, jobs, events, and artifacts references.
3. Implement validated, transactional restore/import with clear conflict behavior and limits.
4. If using provider-native `pg_dump`/restore tooling, verify it is actually available in the deployment environment and suitable for the Vercel runtime. Do not assume it is installed.
5. Preserve current JSON/HTML/Markdown/PDF export capability and session archive round-trip behavior.
6. Never include provider keys, auth secrets, or encryption keys in backups.

**Gate E:** Provider settings and keys survive cold starts and redeployments; file/artifact handling is durable where promised; no production path attempts to write durable data to the deployment filesystem; backup/restore passes against PostgreSQL.

---

# PART F — PRODUCTION AUTHENTICATION, PRIVATE VERCEL ACCESS, AND SECURITY

## F1. Choose one explicit access model

COUNCIL is intended for personal use. Do not build unnecessary enterprise identity infrastructure.

Preferred deployment-level protection:

1. Use Vercel Deployment Protection with Vercel Authentication and the **All Deployments** scope, if currently available for the user's account/plan. Current Vercel documentation and the September 2026 Vercel changelog should be checked at implementation time.
2. Confirm that the production domain, generated deployment URLs, previews, and API routes are all protected—not previews alone.
3. Ensure only the user's authorized Vercel account/team members can access the deployment.
4. Explain that a private Vercel deployment is different from a private GitHub repository. Do not change GitHub repository visibility unless the user authorizes it.
5. If a separate app-level authentication layer is retained, it must be fully implemented and integrated with the frontend. Do not make the user manually attach an undisclosed token to every request.

## F2. Fix the current fail-open authentication bug

The reviewed `backend/security/local-access.js` accepts production requests when neither `Authorization: Bearer` nor `X-Council-Token` is supplied. It also creates a random fallback token when `COUNCIL_API_TOKENS` is missing.

1. Eliminate all fail-open behavior.
2. Every route must be protected either by enforced Vercel Deployment Protection or by a real app-level auth gate. State exactly which layer protects each route.
3. Never allow an unprotected API endpoint simply because credentials are absent.
4. If an app-level token is required, fail production startup or return a clear configuration error when no valid token is configured. Never silently generate a token that the user cannot retrieve.
5. Make authentication apply to all sensitive read and write endpoints, not just POST/PUT/DELETE.
6. Ensure health diagnostics do not leak internal paths, database details, provider configuration, or secrets.
7. Ensure cron authentication is separate from user authentication.
8. Remove the unused in-memory auth-token Set if it is not part of the final design. If auth state must be revocable across instances, store it in a durable shared system.

## F3. Fix CORS and CSRF

The reviewed `vercel.json` sets `Access-Control-Allow-Credentials: true` together with `Access-Control-Allow-Origin: *`, which is not a valid credentialed-browser configuration.

1. For a same-origin frontend and API, remove unnecessary permissive CORS headers entirely.
2. If cross-origin requests are genuinely required, use an exact allowlist of expected origins and the correct credential settings.
3. Validate `Origin` and Fetch Metadata on state-changing requests as appropriate.
4. Protect cookie-based authentication against CSRF.
5. Use Secure, HttpOnly, and appropriate SameSite cookie attributes if cookies are used.
6. Do not trust arbitrary forwarded host headers. Follow the current Vercel proxy/runtime guidance.
7. Keep the CSP and security headers, but test them against actual scripts, styles, API requests, SSE/polling, and exports.

## F4. Rate limiting and abuse resistance

1. Current in-memory rate limiting is per serverless instance and is not a global limit.
2. Use a shared durable rate-limit store or Vercel's current supported firewall/rate controls where appropriate.
3. Apply limits to expensive job creation, provider testing, file uploads, sandbox jobs, and public-facing endpoints.
4. Ensure an unauthorized user cannot spend the owner's provider credits.
5. Avoid adding broad restrictions that break normal single-user usage.

**Gate F:** Test private access from an authorized browser, unauthorized browser, direct API requests, preview URL, production URL, and unauthenticated external client. Confirm every protected surface is actually inaccessible to unauthorized users.

---

# PART G — SAFE CLOUD CODE EXECUTION AND TOOL COMPATIBILITY

## G1. Do not treat VM2 as a secure sandbox

The reviewed `backend/tools/sandbox-manager.js` switches to `vm2` in production. A JavaScript VM library is not equivalent to OS/VM isolation for untrusted model-generated code. Do not claim that this provides a secure security boundary.

1. Verify current Vercel Sandbox availability, API, limits, pricing, and region support from official documentation.
2. Prefer a genuinely isolated sandbox service (such as a currently supported Vercel Sandbox product or another isolated execution provider) for untrusted code.
3. If unavailable or not configured, disable only arbitrary code execution in cloud mode with a clear user-facing explanation. Keep safe non-code tools available.
4. Keep the stronger existing local `bwrap` path for local execution if it is already working and tested.
5. Do not fall back to VM2 in production and label it sandboxed.
6. Do not pass application secrets, provider API keys, database URLs, cookies, or internal auth tokens into the sandbox.
7. Restrict network access, filesystem access, CPU, memory, wall time, process count, and output size.
8. Capture execution records, logs, status, and a reproducible reference.
9. Test attempts to read environment variables, read arbitrary files, access the network, spawn processes, and exceed resource limits.

## G2. Preserve tool permissions

1. Preserve all current tool schemas, permission scopes, execution records, approval previews, and approval decisions.
2. Ensure cloud tool execution checks permission scope on the server, not only in the UI.
3. The model must never grant its own approval or widen its permission scope.
4. Persist approval state and execution state so it survives a new function instance.
5. Separate local filesystem tools from cloud object-storage/workspace tools without changing their user-facing purpose.

**Gate G:** All enabled cloud tools have an actual security and persistence story. Arbitrary code execution is disabled unless the isolated cloud sandbox is configured and passes isolation tests.

---

# PART H — FRONTEND AND USER EXPERIENCE IN THE CLOUD

1. Keep the existing dashboard design and capabilities.
2. Keep API requests same-origin and relative, not hardcoded to `localhost` or `127.0.0.1`.
3. Replace the `{{REQUEST_TOKEN}}` placeholder and old local-only token assumptions with the chosen production auth behavior.
4. Ensure the browser never receives provider keys or encryption secrets.
5. Update local-only interface copy where the deployed app is no longer local.
6. Preserve provider configuration, connection tests, session history, task submission, job status, progress, candidates, research sources, debate, minority reports, evaluations, experiments, approvals, tool logs, quality gates, usage, budgets, presets, and exports.
7. Make network errors and job recovery visible and understandable.
8. Ensure a browser refresh or a mobile device reconnects to the existing job rather than creating duplicate work.
9. Ensure SSE/polling handles authorization and event IDs correctly.
10. Verify responsive behavior on Android/mobile browsers and desktop.
11. Test HTML, PDF, Markdown, JSON, and file download paths in the deployed environment.
12. Escape/sanitize rendered model output and imported content; do not regress output safety.

**Gate H:** End-to-end browser tests cover all major workflows on the Vercel Preview deployment, including mobile viewport behavior.

---

# PART I — BUILD, DEPENDENCIES, CI, AND DEPLOYMENT CONFIGURATION

## I1. Make build commands truthful

The reviewed `package.json` uses build scripts that only echo “Build complete”. This must not be treated as proof that the app is deployable.

1. Use `npm ci` in CI and Vercel where supported.
2. Pin and keep `package-lock.json` consistent with `package.json`.
3. Make `npm run build` perform real validation/build steps required by the app. If no compilation is needed, perform meaningful checks rather than echoing success.
4. Make `npm run vercel-build` run the actual required build/validation path.
5. Verify the configured Node.js runtime is supported by the current Vercel platform and dependencies. Pin a supported runtime version deliberately rather than relying only on `>=24` if reproducibility requires an exact major.
6. Review all native modules and packages for serverless compatibility and deployment bundle size.
7. Remove unused dependencies only after confirming they are unused. In particular, do not keep `vm2` as a misleading security fallback.
8. Run `npm audit --omit=dev`; review findings and resolve or document actual accepted risks.
9. Ensure no secret, `.env`, database file, local data directory, or test credential is committed.

## I2. Add real CI

1. Add GitHub Actions CI if no suitable workflow exists.
2. Run install, lint/static checks, unit tests, PostgreSQL integration tests, security tests, and build checks.
3. Run Playwright tests where the CI environment supports them.
4. Use a disposable test database and test-only secrets.
5. Do not allow CI to deploy production automatically as part of this repair.
6. Show clear pass/fail results and preserve logs without exposing secrets.

## I3. Fix `vercel.json`

1. Verify every property against the current Vercel configuration schema.
2. Fix function paths, static output, route ordering, cron route mapping, headers, runtime settings, memory, region, and max duration.
3. Remove invalid or redundant configuration.
4. Do not hardcode an execution duration without checking current plan and Fluid Compute support.
5. Put the function region near the hosted database region to reduce latency, based on the selected database's actual region.
6. Keep deployment-specific secrets in Vercel environment settings, not in `vercel.json` or source code.
7. Do not assume a `NODE_ENV` entry in the `env` object is a secure secret mechanism.
8. Make Preview and Production use separate database URLs and provider/test credentials where practical.

## I4. Update deployment documentation

Update `VERCEL_DEPLOYMENT.md` with:

- Required and optional environment variables, exact names, descriptions, and formats
- Database creation and connection setup
- Migration execution and verification
- Provider key configuration
- Authentication/deployment protection instructions
- Cron/workflow configuration
- Sandbox configuration or explicit cloud-code-execution limitation
- Vercel project root, framework preset, build/install settings
- Preview deployment procedure
- Production promotion procedure
- Logs, diagnosis, rollback, backups, and recovery
- Costs/limits that depend on the Vercel plan
- The exact manual actions the agent cannot perform without user account access

Update `.env.example` but never place real credentials in it.

**Gate I:** Clean CI passes from a fresh clone with `npm ci`. The Vercel build produces a valid preview deployment, and configuration matches the code's real requirements.

---

# PART J — FULL TEST PLAN AND ACCEPTANCE TESTS

Do not declare the project ready based only on syntax checks or mocked unit tests.

## J1. Static and unit tests

- Syntax-check every JavaScript file, including all new serverless, cron, and worker files.
- Validate JSON configuration and schemas.
- Run all unit tests.
- Test database placeholders and SQL dialect conversion if any conversion layer exists.
- Test validation, idempotency, secrets, auth, rate limits, and error redaction.
- Test job state transitions and checkpoint logic.

## J2. PostgreSQL integration tests

- Empty database migration.
- Repeat migration without duplicate changes.
- Schema parity against SQLite.
- CRUD for all important records.
- JSON/JSONB serialization and parsing.
- Transaction commit and rollback.
- Concurrent writes and queue claiming.
- Lease expiry and worker crash recovery.
- Import/export and archive round trip.
- Backup and restore.

## J3. Provider tests

- Test each provider adapter with mocked responses.
- Test timeout, retries, rate limit, malformed responses, invalid key, unavailable model, and cancellation.
- Test provider keys saved in cloud mode across cold starts and redeployments.
- Test with real credentials only when the user has configured them. Clearly label mocked versus live results.
- Ensure provider keys never appear in browser responses, DB exports, logs, or test snapshots.

## J4. Job and intelligence workflow tests

- Create a task and confirm it is durably queued.
- Execute it with a worker invocation.
- Force termination after a completed stage and resume from checkpoint.
- Simulate provider timeout and recover safely.
- Run multiple jobs concurrently without duplicate claims.
- Pause, resume, and cancel across separate function instances.
- Verify final output, events, usage, sources, candidates, debate, experiments, quality gate, and session status persist.
- Verify the workflow never marks a job completed when a required step failed.

## J5. Security tests

- No credentials: protected routes reject requests unless Vercel Deployment Protection is demonstrably gating the request.
- Invalid/expired credentials: rejected.
- Unauthorized direct API access: rejected.
- Preview and production deployment access: protected as configured.
- CSRF/Origin checks.
- CORS behavior.
- Secret redaction.
- Provider-key isolation.
- Sandbox escape and resource-limit tests if sandbox is enabled.
- File path traversal and upload validation.

## J6. Real Vercel Preview tests

Use a Preview deployment, not production, and perform:

1. Open the protected site.
2. Verify login/access protection.
3. Load dashboard and static assets.
4. Call `/api/health`.
5. Configure a provider and test it (with user-configured credentials).
6. Submit a real task.
7. Observe progress and refresh the browser.
8. Confirm the task continues and results persist.
9. Test multiple simultaneous tasks.
10. Test pause, resume, cancellation, and recovery.
11. Test research, tools, code sandbox if enabled, quality gate, and final synthesis.
12. Test sessions, exports, imports, PDF, backup/restore, and mobile UI.
13. Inspect Vercel function logs and database logs for hidden errors.
14. Confirm no local server or user computer is required.

## J7. Do not promote prematurely

Only recommend production promotion once all P0 and P1 acceptance criteria pass and the user has configured the required account-level settings and credentials.

**Gate J:** A written, evidence-backed acceptance report exists. It separates tests that passed, failed, were skipped, or were impossible due to missing credentials/plan access.

---

# PART K — CURRENT REPOSITORY FINDINGS THAT MUST BE EXPLICITLY RECHECKED

These were observed in the reviewed repository commit. Recheck them against the latest branch before fixing; the code may have changed.

1. `backend/vercel-entry.js` uses the PostgreSQL adapter but preserves many synchronous SQLite-style query call sites. Approximately 110 DB-call locations in that file were found without `await`.
2. `backend/storage/database-postgres.js` returns Promises from `.run()`, `.get()`, `.all()`, and `.exec()`, while the rest of the app expects synchronous values.
3. `database-postgres.js` invokes `runMigrations(db)` without awaiting it.
4. The adapter obtains separate pool clients for each operation; the current migration transaction sequence does not guarantee the same client is used for `BEGIN`, migration SQL, and `COMMIT`.
5. The adapter does not visibly translate SQLite `?` placeholders to PostgreSQL `$1` parameters.
6. SQLite-only SQL and backup/restore logic remain in the Vercel entrypoint, including `VACUUM INTO`, `ATTACH DATABASE`, `PRAGMA`, and SQLite transaction statements.
7. `backend/vercel-entry.js` still starts job processing with a fire-and-forget `Promise.resolve(runIntelligenceLoop(...))` after creating a queued job.
8. `backend/engine/job-queue-processor.js` does not reliably select newly queued jobs, has unawaited DB calls, lacks robust atomic claiming/leases, and does not demonstrate safe continuation within function-duration limits.
9. The reviewed `backend/api/cron/process-jobs.js` has incorrect relative module imports and incorrect root path resolution.
10. Production `backend/security/local-access.js` allows requests when neither a Bearer token nor an `X-Council-Token` is provided, and it generates an inaccessible random fallback when `COUNCIL_API_TOKENS` is absent.
11. `backend/security/auth.js` uses an in-memory token Set and was not visibly connected to route enforcement.
12. `backend/security/secrets.js` falls back to writing `providers.local.json`, which is not durable on Vercel.
13. The frontend still contains a `{{REQUEST_TOKEN}}` placeholder and sends the local token header.
14. `vercel.json` sets credentialed CORS with `Access-Control-Allow-Origin: *`.
15. The general `/api/(.*)` route appears before the more specific cron route.
16. `backend/tools/sandbox-manager.js` uses VM2 in production as a fallback. Do not treat that as strong isolation for untrusted model-generated code.
17. The deployment build scripts in `package.json` were only echoing completion messages.
18. The repository API showed no GitHub Actions workflow runs at the time of review. Recheck whether CI has since been added.
19. The repository was public at the time of review. Do not change GitHub repository visibility without the user's authorization.
20. README feature status still indicated some product features as incomplete (including multi-round debate/scoped autonomy in the reviewed README). Do not claim the Vercel repair finishes those independent product roadmap items.

---

# PART L — MANUAL ACCOUNT AND DEPLOYMENT TASKS FOR THE USER

The coding agent must distinguish code work from account-level steps requiring the user's credentials or explicit action.

Once the code is ready, provide exact instructions for the user to:

1. Create/connect the Vercel project to `bingfram3/Council-debate`.
2. Choose the correct root directory and production branch.
3. Provision the hosted PostgreSQL database in the selected region.
4. Set all required environment variables in Vercel Preview and Production environments separately.
5. Configure provider API keys through the app or environment settings as implemented.
6. Enable Vercel Deployment Protection with Vercel Authentication and **All Deployments**, if available on their current plan/account. Verify production is actually protected; do not assume Preview protection also protects the production domain.
7. Add the user's account/team as the only authorized viewer where possible.
8. Decide separately whether to change the GitHub repository from Public to Private.
9. Deploy a Preview and carry out the complete acceptance test.
10. Promote to Production only after the user approves.

The code agent must not ask the user to share secrets in chat or commit them into Git.

---

# PART M — COMPLETION REPORT FORMAT

At the end, create/update `DEPLOYMENT_REPAIR_REPORT.md` with the following structure:

## 1. Executive status

- Ready for Preview / Blocked / Ready for Production (choose only what evidence supports)
- Latest commit SHA
- Working branch
- Date

## 2. Completed implementation

For each change, list exact files and describe the code change.

## 3. Database report

- Async contract
- SQLite compatibility
- PostgreSQL schema parity
- Migration and transaction behavior
- Integration test results

## 4. Job execution report

- Queue/workflow mechanism selected and why
- Durable checkpoint strategy
- Lease/locking behavior
- Retry, cancellation, pause/resume
- Function duration and recovery behavior

## 5. Security report

- Authentication model
- Deployment protection steps
- CORS/CSRF
- Secret storage and encryption
- Sandbox isolation
- Rate limiting

## 6. Deployment report

- Vercel configuration
- Environment variables required (names only; never values)
- Preview deployment URL if one was actually created
- Deployment logs/results

## 7. Tests

Use a table with columns: Test, Command/Method, Result, Evidence, Notes. Mark each as PASS, FAIL, SKIPPED, or BLOCKED.

## 8. Remaining manual steps

List only actions that genuinely require the user's Vercel/GitHub/database account or credentials.

## 9. Known limitations

Identify any remaining product feature gaps independently from deployment issues.

## 10. Recommendation

State whether the user should proceed to Preview, fix additional blockers, or approve production promotion.

---

# PART N — DEFINITION OF DONE

COUNCIL is ready for private Vercel production use only when all of the following are true:

- The same existing COUNCIL project runs locally and on Vercel.
- No local server or user computer must stay on for cloud use.
- All deployed routes and static assets work through a supported Vercel Fastify/function integration.
- PostgreSQL is fully integrated with correct async operations, parameterized queries, transactions, migrations, and schema parity.
- Persistent user data and provider settings survive cold starts and redeployments.
- Provider API keys remain server-side and never leak to the browser or logs.
- Jobs are durably queued, claimed exactly once at a time, checkpointed, resumed, and recovered after interruption.
- Pause, resume, cancel, progress, and history work across separate function instances.
- Every sensitive route is protected; missing auth configuration cannot silently permit access.
- Vercel project access protection covers production as well as previews and generated deployment URLs.
- CORS/CSRF/security headers are correct for the actual same-origin deployment.
- Arbitrary code execution is genuinely isolated or disabled in cloud mode; VM2 is not presented as a secure sandbox.
- File handling, import/export, PDF, backups, and restore work with cloud-compatible storage.
- The original dashboard and important COUNCIL capabilities are preserved.
- Unit, integration, PostgreSQL, security, browser, and real Preview deployment tests pass or have explicitly justified blocked items.
- The completion report states exactly what was and was not verified.

**North-star rule:** Make COUNCIL reliably available through its private Vercel URL while preserving its intelligence and innovation capabilities. Do not optimize for the appearance of finishing the migration. Optimize for a deployment that actually works, protects the user's API credits and data, survives serverless interruptions, and can be maintained without a local server.

---

# OFFICIAL REFERENCES THE AGENT MUST RECHECK

Use current documentation at implementation time; these links are starting points, not substitutes for checking the current version and plan limits.

- Vercel Fastify: https://vercel.com/docs/frameworks/backend/fastify
- Vercel Functions: https://vercel.com/docs/functions
- Vercel Function limits: https://vercel.com/docs/functions/limitations
- Vercel Function duration: https://vercel.com/docs/functions/configuring-functions/duration
- Vercel runtimes and filesystem: https://vercel.com/docs/functions/runtimes
- Vercel streaming: https://vercel.com/docs/functions/streaming-functions
- Vercel Deployment Protection: https://vercel.com/docs/deployment-protection
- Vercel Authentication: https://vercel.com/docs/deployment-protection/methods-to-protect-deployments/vercel-authentication
- Vercel production deployment checklist: https://vercel.com/docs/production-checklist
- Vercel changelog on production deployment protection (September 9, 2026): https://vercel.com/changelog/protect-production-deployments-for-free-on-every-plan
- Vercel changelog on longer-running Functions (June 15, 2026): https://vercel.com/changelog/vercel-functions-can-now-run-up-to-30-minutes

**Final instruction:** Start with Part A and continue in order through Part N. Make real code changes, run the relevant tests after every milestone, preserve the same COUNCIL project, and never report success without evidence.
