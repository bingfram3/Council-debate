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

- The full specification includes broader research, sandboxed code execution, approval workflows, and benchmark infrastructure; this release implements the core local backend, provider gateway, SQLite persistence, mission-loop orchestration, and dashboard.
- Provider search is not yet exposed as a separate research adapter.
- Code execution is intentionally disabled until a real operating-system sandbox is verified.
- Pause/resume waits at safe stage boundaries; interrupted running jobs are marked interrupted and require a safe manual restart.
- Provider adapters are tested with mocked responses; live provider authentication requires a real configured credential.