# COUNCIL — Vercel Deployment Change Checklist

**Purpose:** Adapt the existing COUNCIL project for reliable private deployment on Vercel. This is an infrastructure migration checklist, not a proposal to create a separate COUNCIL version or redesign the intelligence engine.

## 1. Backend deployment

- [ ] Adapt `backend/server.js` to run as a Vercel-compatible Fastify application.
- [ ] Replace local server startup and static-serving assumptions with Vercel-compatible routing.
- [ ] Remove the hardcoded `127.0.0.1:4317` requirement in production.
- [ ] Configure production runtime, port, and environment handling.
- [ ] Preserve existing API routes and frontend API compatibility.
- [ ] Add the required Vercel deployment configuration.

## 2. Database and persistent storage

- [ ] Replace SQLite with hosted PostgreSQL, preferably Neon.
- [ ] Migrate existing database tables, relationships, indexes, and migrations.
- [ ] Preserve sessions, jobs, candidates, research, experiments, approvals, usage, and benchmark history.
- [ ] Replace local filesystem persistence with durable cloud storage where necessary.
- [ ] Adapt database backup and restore functionality to PostgreSQL.

## 3. Provider API keys and configuration

- [ ] Replace `data/providers.local.json` with persistent server-side configuration.
- [ ] Store provider API keys securely on the backend.
- [ ] Keep API keys out of frontend responses, browser storage, logs, and exports.
- [ ] Preserve the existing provider configuration interface.
- [ ] Add Vercel environment variables for deployment secrets and database connections.

## 4. Background jobs and orchestration

- [ ] Adapt the current job engine to Vercel's execution lifecycle.
- [ ] Replace unreliable fire-and-forget background execution with durable job orchestration.
- [ ] Ensure long-running AI workflows can continue beyond individual function execution limits.
- [ ] Preserve parallel agent execution and dependency management.
- [ ] Preserve retries, cancellation, pause/resume, and failure recovery.
- [ ] Preserve live job progress and activity updates, adapting Server-Sent Events (SSE) if necessary.

## 5. Code execution and tools

- [ ] Replace local Linux `bwrap` execution with a cloud-compatible isolated sandbox.
- [ ] Preserve calculator, statistics, parsing, network, file, and other existing tools.
- [ ] Preserve tool permission scopes and approval enforcement.
- [ ] Ensure sandboxed code cannot access application secrets or unrestricted infrastructure.
- [ ] Preserve execution logs and reproducibility records.

## 6. Security and private access

- [ ] Replace local-origin-only protection with production authentication.
- [ ] Restrict application access to the owner's authorized account(s).
- [ ] Protect API routes against unauthorized requests.
- [ ] Configure secure sessions and cookies.
- [ ] Configure appropriate CORS, CSRF protection, and security headers.
- [ ] Preserve rate limiting and safe logging.
- [ ] Ensure deployment previews are protected as well as production deployments.

## 7. Frontend compatibility

- [ ] Adapt API URLs for the deployed application.
- [ ] Preserve the existing dashboard and responsive design.
- [ ] Preserve all provider settings and configuration features.
- [ ] Preserve live progress, activity views, session management, and exports.
- [ ] Ensure file uploads and downloads work in the cloud.
- [ ] Verify the application works on mobile browsers.

## 8. Vercel and GitHub configuration

- [ ] Connect the existing GitHub repository to Vercel.
- [ ] Configure the correct project root, build command, and output settings.
- [ ] Configure production environment variables.
- [ ] Configure database connection settings.
- [ ] Configure deployment protection.
- [ ] Change GitHub repository visibility to Private if private source code is desired.
- [ ] Configure automatic deployments from the chosen production branch.

## 9. Testing before deployment

- [ ] Run all existing unit and integration tests.
- [ ] Run frontend Playwright tests.
- [ ] Test every provider adapter with real credentials.
- [ ] Test simultaneous AI jobs.
- [ ] Test long-running jobs and recovery after interruption.
- [ ] Test database persistence across redeployments.
- [ ] Test code sandbox isolation.
- [ ] Test authentication and unauthorized access.
- [ ] Test imports, exports, backups, and restores.
- [ ] Test the complete COUNCIL intelligence workflow from task submission to final delivery.

## 10. Capabilities that must be preserved

The deployment migration must not remove or weaken these existing or planned COUNCIL capabilities:

- Adaptive task understanding and planning
- Multi-agent intelligence and role assignment
- Solution exploration and invention
- Research and evidence management
- Fact-checking and contradiction detection
- Debate and independent evaluation
- Iterative improvement
- Experiments and verification
- Tool execution and permissions
- Quality gates and final synthesis
- Session history and workspace management
- Usage, cost, and benchmark tracking
- Existing dashboard functionality

## Implementation rules

1. **Keep the existing COUNCIL project.** Do not create a separate application or an unnecessary parallel version.
2. **Change deployment infrastructure, not the product's identity.** Preserve the COUNCIL mission, intelligence engine, workflows, and user experience.
3. **Inspect before changing.** Verify each checklist item against the current repository; do not assume every item requires a code change if it is already supported.
4. **Prefer the smallest reliable migration.** Avoid unrelated rewrites and new infrastructure that does not materially improve Vercel compatibility.
5. **Do not claim completion without evidence.** Report which changes were implemented and which tests actually passed. Distinguish static checks from runtime, integration, and live-provider tests.
6. **Call out unfinished product features separately.** A successful Vercel migration does not mean incomplete COUNCIL intelligence features have been implemented.

## Completion criteria

COUNCIL is ready for deployment when the existing application can be opened through its protected Vercel URL without starting a local server; its data and configuration persist across deployments; its AI jobs can reliably complete and recover; its tools execute within appropriate isolation; and the complete application passes the relevant deployment and workflow tests.
