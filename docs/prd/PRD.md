# Balcão Harness

## 1. Executive Summary

The Balcão Harness is the engineering scaffolding that turns Balcão — the company's legacy ticket desk (Express + Prisma + Postgres API, a separate AI triage worker and a React + Vite front) — into a codebase that several coding agents can work on at the same time, each in its own git worktree, without human supervision. It does not add product features and does not change a single HTTP response: the base repository's black-box suite (`blackbox/`) is the contract that must keep passing.

It is built for the AI coding agents (Claude Code, Codex, Gemini CLI, Cursor) and the developers who orchestrate them, and it is verified by a grader who follows a public, scripted flow. Its core value is that any agent can, from a clean clone, start the full stack with one command, change code guided by mechanical gates, and prove it broke nothing — while a second worktree runs in parallel with its own ports, database, attachments folder and worker.

At a high level it consists of: shell entry points (`./scripts/up.sh`, `./scripts/down.sh`, `./scripts/gates.sh`) that derive a per-copy identity from the worktree path; a shared Postgres container hosting one database per copy; an idempotent seed; centralized configuration on both API and front; a gates command that aggregates tsc, ESLint, Vitest, dependency-cruiser and knip into one line per violation (`G4 api/src/http/routes/stats.ts`); a refactor that makes today's code obey invariants G1–G10 plus four project rules (R1–R4) without suppressions; a versioned pre-commit hook; a lean `AGENTS.md` index; a human README; and an incident log that shows the harness learning from agent mistakes.

## 2. Problem and Opportunity

### The Problem

**Single-copy assumptions block parallel work**
- Fixed addresses everywhere: API port 4000 hardcoded in `api/src/main.ts`, CORS pinned to `http://localhost:5173` in `api/src/http/app.ts`, Vite `strictPort: 5173`, `http://localhost:4000` written 3 times in `web/src`, attachments in `/tmp/balcao/uploads`, Postgres on host port 5432 with a single `balcao` database.
- A second worktree fails on the first `npm run dev` (EADDRINUSE), and even if ports were changed both copies would share one database, one uploads folder and two workers racing on the same `pending` tickets.
- On the reference development machine host port 5432 is already taken by another project's Postgres, so the current `docker compose up` fails before anything starts.

**Startup is manual, fragile and non-repeatable**
- The README requires 6 steps across 3 terminals (compose, install + `.env` copy, migrate + seed, API, worker, front).
- The seed uses `create` and fails with "Unique constraint failed" on a second run; the documented fix is `docker compose down -v`, which wipes all data.
- There is no "stop" command; the documented recovery is `kill -9` on whatever holds the port, which can kill another copy's processes.

**Documentation lies to agents**
- `CLAUDE.md` cites `api/src/controllers/`, `api/src/middlewares/` and `api/tests/` (none exist) and orders `npm run migrate` (no such script).
- It contradicts the codebase ("never put tests inside `src/`" while unit tests live in `api/src/**/*.test.ts") and teaches bad practice ("use `any` to avoid blocking delivery", `kill -9`, "never change ports 4000, 5173 and 5432").
- Every agent session reads it first, so each wrong line is replicated by every agent.

**Architecture drift is invisible and self-reinforcing**
- 5 of 5 route files import `api/src/repositories/` directly (G4); `stats.ts` and `health.ts` talk to Prisma.
- `process.env` is read in 6 files outside `api/src/config/` and `import.meta.env` in 3 files outside a front config module (G5).
- Services import Express types and `HttpError` from `http/` (G6); `openai` is imported in a route (G7); `ticket-service` ↔ `notification-service` form an import cycle (G9); `lodash` and `api/src/utils/legacy-sla.ts` are unused (G10); explicit `any` appears in routes and the worker (G2).
- No gate exists, so agents learn the wrong pattern from the code they read and copy it.

**Mistakes are not captured**
- Agent errors are fixed ad hoc and repeat in the next session; nothing records what went wrong or which harness change prevents it.

### The Opportunity

- **Single-copy assumptions → per-copy identity and isolation (F01, F02, F04, F05):** a slug derived from the worktree path yields stable, free ports, a dedicated database `balcao_<slug>` in one shared Postgres on a free host port, and a per-copy uploads folder; all addresses flow from centralized config, so the front talks only to its own API.
- **Manual startup → one idempotent command pair (F03, F05, F06):** `./scripts/up.sh` installs with the lockfile, migrates, seeds idempotently, starts API, worker and front in the background, waits for health and prints the copy's addresses; rerunning it is safe. `./scripts/down.sh` stops exactly what that copy started.
- **Lying docs → verified, minimal docs (F12, F13):** a ≤60-line `AGENTS.md` index in which every command and path is tested, `CLAUDE.md` reduced to a pointer, details pushed to `docs/`, and a README for humans.
- **Invisible drift → mechanical gates and a refactor that obeys them (F07, F08, F09, F10, F11):** one gates command reports every violation as `ID file`, the code is refactored until it passes without suppressions, four project rules protect what the investigation uncovered, and a pre-commit hook blocks type and lint errors before they reach history.
- **Uncaptured mistakes → incident log (F14):** each real agent error becomes an entry pointing to the commit that changed the harness so the error cannot recur.

## 3. Target Audience

### Primary Users

**Coding Agent (primary consumer)**
- An LLM-driven agent (Claude Code, Codex, Gemini CLI, Cursor) dropped into one worktree with no human beside it; reads `AGENTS.md`/`CLAUDE.md` at session start and follows them literally.
- Needs a single command to start and stop its copy, a single command to check its work, and error messages that name the rule and the file so it can self-correct.
- Learns patterns from the code it reads, so the code itself must already demonstrate the layering rules.

**Developer / Agent Orchestrator**
- A team member who creates worktrees (`git worktree add`), dispatches agents in parallel and reviews their output.
- Needs copies that never collide (ports, database, attachments, worker) and a stop command that never kills another copy.
- Needs a human README explaining how to run, which rules exist, why the copies are isolated the way they are, and where the incident log is.

**Grader**
- Follows the public evaluator flow on a Linux or macOS machine with only Docker, Git and Node.js LTS installed.
- Clones into an empty folder, runs the up command twice, creates a second worktree, runs the base repository's black-box suite against both copies, plants unseen violations of G1–G10 in new files inside the fixed folders, tests the hook and inspects tool configs for exclusions.
- Rejects anything that only works with one copy or only catches the kit's sample violations.

### Behavioral Profile

All three profiles operate exclusively from the terminal, trust only what they can execute, and judge the harness by whether the next action succeeds on the first try. None of them will read long documents end to end: they need short entry points (`AGENTS.md`, README "Como rodar") that link to detail only when needed. They work against a frozen contract (HTTP API, seed accounts, fixed folders) and expect any deviation to be caught mechanically rather than by review.

## 4. Objectives

### Product Objectives

1. **Start and stop** any copy of Balcão from a clean clone with one command each, repeatably and without manual steps.
2. **Isolate** two or more concurrent copies so that ports, database, attachments and worker never overlap.
3. **Enforce** invariants G1–G10 and project rules R1–R4 through a single gates command and a pre-commit hook, with the current code passing without suppressions or exclusions.
4. **Preserve** the HTTP behavior of the API exactly as it is today.
5. **Guide** agents with truthful, minimal documentation and a record of incidents that fed back into the harness.

### Success Metrics

| Objective | Metric | Measurement condition |
|---|---|---|
| Start and stop | `./scripts/up.sh` exits 0 and `/api/health` returns 200 in ≤ 5 min on a clean clone (≤ 60 s on a rerun) | Fresh clone in an empty folder on a machine with only Docker, Git and Node.js LTS |
| Start and stop | 2 consecutive `up` runs without `down` both exit 0; the 3 seed accounts log in; user count stays at exactly 3 seed users + test-created users | Run `up` twice, then `POST /api/auth/login` for each seed account |
| Isolate | 2 worktrees running simultaneously report 2 distinct API ports, 2 distinct front ports, 2 distinct database names and 2 distinct uploads folders | Compare the summary printed by `up` in `copia-a` and `copia-b` |
| Isolate | A ticket created in copy A is absent from copy B's list; each copy triages its own ticket in ≤ 15 s | Evaluator step 3 |
| Enforce | `./scripts/gates.sh` exits 0 on `main`; `kit-gates/verificar.sh` reports 100% `barrada` | `bash kit-gates/verificar.sh . "./scripts/gates.sh"` on a clean tree |
| Enforce | 0 matches for `eslint-disable\|@ts-ignore\|@ts-expect-error\|@ts-nocheck` in `api/src` and `web/src`; 0 files of those folders excluded from any tool except `api/src/config/` (G5) and `web/src/config/` (G5) | `git grep` + inspection of tool configs |
| Enforce | Hook blocks 2 of 2 evaluator commits (type error, unused variable) | Evaluator step 7 on a fresh clone after `up` |
| Preserve | Base repository black-box suite: 100% of tests pass against both copies, with no AI key | `API_URL=<copy API> npm test` in `base-oficial/blackbox` |
| Guide | `wc -l AGENTS.md` ≤ 60; 100% of commands and paths cited in it execute or exist | Evaluator step 10 |
| Guide | ≥ 3 incident entries, each with a hash that `git show --stat` resolves to a commit touching scripts, gate config, hooks or agent docs | Evaluator step 10 |

## 5. User Stories

### F01. Copy Identity and Address Allocation
- As a coding agent, I want my worktree to get its own API port, front port, database name and uploads folder automatically so that I never collide with another agent's copy.
- As a developer, I want the same worktree to keep the same addresses across reruns so that bookmarks and `API_URL` values stay valid.
- As the system, I want to skip a port that is already taken by an unrelated process so that startup does not fail on a busy machine.

### F02. Shared Postgres with Per-Copy Database
- As a coding agent, I want my copy to have its own database inside a Postgres that the harness starts for me so that my test data never leaks into another copy.
- As a developer, I want the harness Postgres to avoid host port 5432 when it is taken so that Balcão coexists with other projects' databases.
- As the system, I want to keep the shared Postgres running while any copy still uses it so that stopping one copy never breaks another.

### F03. Idempotent Seed
- As a coding agent, I want to run the seed any number of times on the same database so that rerunning startup never fails with a unique-constraint error.
- As a grader, I want the three seed accounts to log in after every startup so that the black-box suite and the front login work.

### F04. Centralized Configuration
- As a coding agent, I want every environment variable to be read in exactly one config module per side (API and front) so that I know where to add or change configuration.
- As the system, I want the API port, CORS origin, uploads folder, database URL and front API URL to come from configuration so that each copy can be pointed at its own addresses.

### F05. One-Command Startup
- As a coding agent, I want to run `./scripts/up.sh` in a clean clone and get API, worker and front running with the database migrated and seeded so that I can start working immediately.
- As a developer, I want the startup to print the API URL, front URL, database name and uploads folder of this copy so that I can open the right front and point tests at the right API.
- As a coding agent, I want to rerun `./scripts/up.sh` without stopping first and have it succeed so that I do not need to know the current state of my copy.
- As the system, I want startup to activate the versioned git hooks so that a fresh clone is protected without an extra step.

### F06. Copy Shutdown
- As a coding agent, I want `./scripts/down.sh` to stop the API, worker and front that my copy started so that I can release resources cleanly.
- As a developer, I want stopping copy B to leave copy A fully responsive so that parallel agents are not disrupted.
- As a coding agent, I want `./scripts/down.sh` to succeed even if nothing is running so that I can call it defensively.

### F07. Gates Command
- As a coding agent, I want to run `./scripts/gates.sh` and get one line per violation with the rule ID and the file so that I can fix exactly what is wrong.
- As a grader, I want the gates command to run every check even when an early one fails so that a single run reveals all violations.
- As a grader, I want violations written in unexpected forms (type-only imports, bracket access to `process.env`, re-exports, new file names) to be caught so that the gates protect the rule, not the sample.

### F08. Layered Architecture Refactor
- As a coding agent, I want routes to call only services so that I learn the intended layering from the code I read.
- As a coding agent, I want services to raise domain errors instead of HTTP errors so that business rules stay independent of Express.
- As the system, I want all OpenAI usage behind `api/src/integrations/` so that the fake AI mode stays the default and the real one stays compiling.
- As a grader, I want every black-box test to keep passing after the refactor so that the HTTP contract is unchanged.

### F09. Code Hygiene Cleanup
- As a coding agent, I want zero type errors, zero lint warnings, zero import cycles and zero unused files, exports or dependencies so that any new warning I introduce is obviously mine.
- As the system, I want unit tests to run and pass after every cleanup so that removals never break behavior.

### F10. Project Rules R1–R4
- As a coding agent, I want the gates to reject hardcoded hosts, ports and temp paths outside config so that I cannot reintroduce single-copy assumptions.
- As a coding agent, I want the gates to reject `@prisma/client` imports outside repositories, impure domain modules and worker imports of HTTP code so that the layering cannot erode.
- As a grader, I want each project rule to have a documented motivation and a versioned violation example that makes the gates fail when applied.

### F11. Pre-Commit Hook
- As a coding agent, I want a commit with a type error or an unused variable to be blocked locally so that broken code never enters history.
- As a grader, I want to read the hook configuration and see that it runs type checking and lint.

### F12. Agent Documentation
- As a coding agent, I want a short `AGENTS.md` that tells me how to start, stop, run gates, which seed accounts exist, which layer rules apply and where details live.
- As a coding agent using Claude Code, I want `CLAUDE.md` to send me to `AGENTS.md` so that I never read stale instructions.
- As a grader, I want every command and path in `AGENTS.md` to work so that the documentation is trustworthy.

### F13. Human README
- As a developer, I want the README to explain prerequisites, the up/down/gates commands and what startup prints so that I can run Balcão without reading scripts.
- As a grader, I want the README to list the rules with their tools, how to apply each project-rule violation example, the isolation and refactor decisions and a link to the incident log.

### F14. Incident Log
- As a developer, I want each real agent mistake recorded with what happened, the harness change that prevents it and the commit hash so that the team sees the harness learning.
- As a grader, I want each recorded hash to resolve to a commit that touches the harness.

## 6. Functionalities

### F01. Copy Identity and Address Allocation

**Provides:**
- Copy slug, API port, front port, database name and uploads folder path (used by F02, F05)

**Capabilities:**
- Implemented as a sourced shell library `scripts/lib/identity.sh` (POSIX-compatible Bash, runs on Linux and macOS Bash 3.2+; no `make`, no Python).
- Slug: `<sanitized basename of worktree root>-<first 6 hex chars of sha1 of absolute worktree path>`, lowercase, `[a-z0-9_]` only, max 40 characters (e.g. `copia_b_3f9a1c`). Uses `shasum` (macOS) or `sha1sum` (Linux), whichever exists.
- Offset N = (integer value of the hash) mod 200; candidate API port = 4100 + N, candidate front port = 5200 + N (outside 3000, 4000, 5173 and 5432, which the legacy docs reserve).
- Free-port check via Node (`net.createServer().listen`) so it behaves identically on Linux and macOS; if the candidate is busy and not owned by this copy, probe the next port up to 50 attempts.
- Database name: `balcao_<slug>`; uploads folder: `<worktree>/.run/uploads` (absolute path).
- State persisted in `<worktree>/.run/env` (key=value: `SLUG`, `API_PORT`, `WEB_PORT`, `DB_NAME`, `UPLOAD_DIR`, `PG_PORT`); on rerun the stored values are reused if the ports are free or held by this copy's own PIDs.
- `.run/` is added to `.gitignore`; it lives inside the worktree, so each worktree has its own.

**Experience:**
- Invisible to the user except through the summary printed by F05. Agents never set ports manually; if they need the addresses later they read `.run/env` (documented in `AGENTS.md`).

### F02. Shared Postgres with Per-Copy Database

**Consumes:**
- F01: copy slug, database name

**Provides:**
- Postgres host port and per-copy database URL (`postgresql://balcao:balcao@localhost:<PG_PORT>/balcao_<slug>`) (used by F05)

**Capabilities:**
- One Docker container named `balcao-postgres` (image `postgres:16`, user/password `balcao`), started from `docker-compose.yml` with a fixed compose project name `balcao-shared` and a named volume `balcao-pgdata`, so every worktree targets the same container regardless of folder name.
- Host port chosen once: if the container already exists, its mapped port is read with `docker port balcao-postgres 5432`; otherwise the first free port from 55432 upward (max 50 attempts) is used and passed to compose as `BALCAO_PG_PORT`.
- Readiness: poll `pg_isready` inside the container every 1 s, up to 60 s.
- Per-copy database created with `CREATE DATABASE balcao_<slug>` only if absent (checked via `psql -tAc "SELECT 1 FROM pg_database WHERE datname=..."`), executed through `docker exec`, so no local `psql` is required.
- Reference counting for shutdown: a copy registers itself by writing `<worktree-path>` to a registry table `balcao_copies` in the `postgres` maintenance database (insert on up, delete on down). F06 stops the container only when the registry is empty after removing itself and no other registered worktree has live processes.

**Experience:**
- Startup prints `Postgres: localhost:<PG_PORT> (container balcao-postgres)` and `Banco: balcao_<slug>`.
- If Docker is not running, the script stops before touching anything else.

**Error Handling:**
- Docker daemon unreachable → exit 1 with `ERRO: Docker não está rodando. Inicie o Docker e rode ./scripts/up.sh de novo.`
- No free port in 55432–55481 → exit 1 with `ERRO: nenhuma porta livre para o Postgres entre 55432 e 55481.`
- Postgres not ready in 60 s → exit 1 with `ERRO: Postgres não respondeu em 60s. Veja: docker logs balcao-postgres`
- Database creation fails → exit 1 with the psql error and `ERRO: não foi possível criar o banco balcao_<slug>.`

### F03. Idempotent Seed

**Provides:**
- Seed command safe to run repeatedly on the same database (used by F05)

**Capabilities:**
- `api/prisma/seed.ts` rewritten with `upsert` keyed by e-mail for the 3 accounts: `admin@balcao.dev`/`Admin@123` (admin), `agente@balcao.dev`/`Agente@123` (agent), `cliente@balcao.dev`/`Cliente@123` (customer). On update the password hash, name and role are reset to the seed values, so the accounts always log in.
- The 3 sample tickets ("Não consigo emitir a segunda via do boleto", "Erro ao salvar o perfil", "Dúvida sobre troca de senha") with their replies are created only when the seed customer has no ticket with that exact title; a second run creates 0 tickets.
- The seed never deletes data and never touches users or tickets created by tests.
- Account e-mails, passwords, names and roles are identical to the current seed (frozen contract).

**Experience:**
- First run prints `seed ok: admin@balcao.dev, agente@balcao.dev, cliente@balcao.dev (3 chamados de exemplo criados)`; subsequent runs print `... (chamados de exemplo já existiam)`.

**Error Handling:**
- Database unreachable → the seed exits 1 with the Prisma connection error; F05 aborts and prints `ERRO: seed falhou, veja .run/logs/seed.log`.
- Partial failure while creating sample tickets → each ticket is created in its own transaction together with its replies, so a rerun completes the missing ones without duplicates.

### F04. Centralized Configuration

**Provides:**
- API configuration object with `port`, `corsOrigin`, `databaseUrl`, `jwtSecret`, `uploadDir`, `aiMode`, `openaiApiKey`, `triageIntervalMs`, `nodeEnv` (used by F08)
- API environment variables read by the config module: `PORT`, `CORS_ORIGIN`, `DATABASE_URL`, `UPLOAD_DIR`, `JWT_SECRET`, `AI_MODE`, `OPENAI_API_KEY`, `TRIAGE_INTERVAL_MS` (used by F05)
- Front variables: `VITE_API_URL` (read in `web/src/config/`, exposed as `apiUrl`) and `BALCAO_WEB_PORT` (read in `web/vite.config.ts`) (used by F05)

**Capabilities:**
- `api/src/config/env.ts` (or sibling modules inside `api/src/config/`) is the only place in `api/src/` that reads `process.env`; validated with zod. Defaults keep today's behavior when variables are missing: `PORT=4000`, `AI_MODE=fake`, `JWT_SECRET=dev-secret`, `UPLOAD_DIR=/tmp/balcao/uploads`, `TRIAGE_INTERVAL_MS=2000`, `CORS_ORIGIN=http://localhost:5173` — defaults live only in `config/`.
- `web/src/config/` (e.g. `web/src/config/env.ts`) is the only place in `web/src/` that reads `import.meta.env`; exports `apiUrl` (from `VITE_API_URL`, default `http://localhost:4000`). `web/src/api/client.ts`, `web/src/api/tickets.ts` and `web/src/pages/TicketDetailPage.tsx` consume it.
- `web/vite.config.ts` reads `BALCAO_WEB_PORT` (default 5173) with `strictPort: true`; it is outside `web/src`, so G5 does not apply to it.
- CORS origin set to the copy's own front URL, so each front can only talk to its own API.
- `api/.env.example` updated with every variable the config reads (including `CORS_ORIGIN`); F05 does not need `api/.env` — it passes variables in the process environment, and the npm scripts keep working when a developer chooses to create `.env`.

**Experience:**
- An agent adding a new setting edits exactly one file per side; G5 tells it which file when it gets it wrong.

### F05. One-Command Startup

**Consumes:**
- F01: copy slug, API port, front port, database name, uploads folder path
- F02: Postgres host port and per-copy database URL
- F03: seed command safe to run repeatedly
- F04: API configuration variables (`PORT`, `CORS_ORIGIN`, `DATABASE_URL`, `UPLOAD_DIR`, `JWT_SECRET`, `AI_MODE`, `TRIAGE_INTERVAL_MS`) and front variables (`VITE_API_URL`, `BALCAO_WEB_PORT`)

**Provides:**
- Per-copy runtime state in `.run/` (PID files `api.pid`, `worker.pid`, `web.pid`; logs in `.run/logs/`; addresses in `.run/env`) (used by F06)
- Up command `./scripts/up.sh` and its printed summary (API URL, front URL, database, uploads folder) with the `.run/env` keys (used by F12)
- Installed dependencies in `api/` and `web/` and git hooks path activated (`core.hooksPath=.githooks`) (used by F11)

**Capabilities:**
- Entry point `./scripts/up.sh` (executable, `#!/usr/bin/env bash`, `set -euo pipefail`), runnable from any subfolder of the worktree (resolves root with `git rev-parse --show-toplevel`).
- Preflight: checks `docker`, `git`, `node` (≥ 22) and `npm`; prints which one is missing.
- Steps, in order:
  1. F01 identity; 2. F02 Postgres + database; 3. `npm ci` in `api/` and `web/` only when `node_modules` is missing or `package-lock.json` is newer than `node_modules/.package-lock.json` (respects the lockfile, never rewrites it); 4. `npx prisma generate`; 5. `npx prisma migrate deploy`; 6. seed (F03); 7. `git config core.hooksPath .githooks`; 8. start API (`tsx src/main.ts`), worker (`tsx src/jobs/triage-worker.ts`) and front (`vite`) with `nohup`, each in its own process group, PIDs in `.run/*.pid`, output in `.run/logs/{api,worker,web}.log`; 9. wait for `GET http://localhost:<API_PORT>/api/health` = 200 (up to 60 s) and for the front port to accept connections (up to 60 s).
- Idempotent rerun: for each of API, worker and front, if the PID file points to a live process of this copy it is kept (not restarted); dead or stale PID files are cleaned and the process is started. Migrations and seed always run (both idempotent).
- `AI_MODE=fake` unless the developer explicitly exports another value; no AI key needed.
- Total runtime target: ≤ 5 min on a clean clone, ≤ 60 s on a rerun.

**Experience:**
- Progress lines prefixed with `[up]` for each step (`[up] instalando dependências da api...`).
- Final summary block, always printed on success:
  ```
  Balcão no ar (cópia copia_b_3f9a1c)
    API:     http://localhost:4137
    Front:   http://localhost:5237
    Banco:   balcao_copia_b_3f9a1c (Postgres em localhost:55432)
    Anexos:  /home/user/copia-b/.run/uploads
    Logs:    /home/user/copia-b/.run/logs
  Para derrubar: ./scripts/down.sh
  ```
- Exit code 0 on success, 1 on any failure, with the failing step named.

**Error Handling:**
- Missing prerequisite → exit 1 with `ERRO: <ferramenta> não encontrado. Pré-requisitos: Docker, Git, Node.js 22+.`
- `npm ci` fails → exit 1 with `ERRO: npm ci falhou em <pasta>, veja .run/logs/install-<pasta>.log`.
- Migration fails → exit 1 with `ERRO: migrations falharam, veja .run/logs/migrate.log`; processes are not started.
- API health not 200 in 60 s → exit 1 with `ERRO: a API não respondeu em 60s, veja .run/logs/api.log`; processes started in this run are stopped so the copy is not left half-up.
- A process exits during startup (e.g. port race) → the script detects the dead PID, prints the last 20 lines of its log and exits 1.

### F06. Copy Shutdown

**Consumes:**
- F05: per-copy runtime state in `.run/` (PID files and `.run/env`)

**Provides:**
- Down command `./scripts/down.sh` (used by F12)

**Capabilities:**
- Entry point `./scripts/down.sh`; runnable from any subfolder of the worktree.
- Stops API, worker and front by sending SIGTERM to each process group recorded in this copy's PID files (covers `tsx watch`/Vite child processes); waits up to 10 s, then SIGKILL on the group; removes PID files.
- Never kills by port number and never touches processes not recorded in this worktree's `.run/`.
- Unregisters the copy from the shared Postgres registry (F02) and stops the `balcao-postgres` container only when no other registered copy remains; the volume and every database are preserved (no `down -v`).
- Keeps `.run/env`, `.run/uploads` and the database, so the next `up` reuses the same addresses and data.
- Idempotent: with nothing running it prints `[down] nada rodando nesta cópia` and exits 0.

**Experience:**
- Prints one line per component: `[down] api parada (pid 12345)`, `[down] worker parado`, `[down] front parado`, then either `[down] Postgres mantido (outra cópia em uso)` or `[down] Postgres parado (última cópia)`.

**Error Handling:**
- PID file points to a PID reused by an unrelated process → the script checks that the process command line contains the worktree path before signaling; otherwise it only deletes the stale PID file and warns `[down] pid <n> não pertence a esta cópia, ignorado`.
- Docker unreachable during shutdown → node processes are still stopped; prints `[down] aviso: Docker indisponível, Postgres não verificado` and exits 0.
- Process ignores SIGTERM → SIGKILL after 10 s, reported as `[down] <componente> forçado (SIGKILL)`.

### F07. Gates Command

**Provides:**
- Gate runner `./scripts/gates.sh` with per-rule output lines `<ID> <file> [dependency]` and exit code (used by F08, F09, F10, F11)
- Tool configurations: `api/tsconfig.json`, `web/tsconfig.json`, `api/eslint.config.mjs`, `web/eslint.config.mjs`, dependency-cruiser and knip configs (used by F10, F11)

**Capabilities:**
- Tools installed as devDependencies of `api/` and `web/` (each package owns its configs); gates refuse to run without `node_modules` and print `rode ./scripts/up.sh primeiro`.
- Rule → tool mapping:
  - **G1** `tsc --noEmit -p api` and `tsc --noEmit -p web` (web tsconfig covers all of `web/src`, including `.ts` and `.tsx`).
  - **G2** ESLint flat config with `typescript-eslint` on `api/src` and `web/src`, `--max-warnings 0`; at least `@typescript-eslint/no-unused-vars` (vars, args, imports, caught errors) and `@typescript-eslint/no-explicit-any` as errors.
  - **G3** `vitest run` in `api/` (pattern `src/**/*.test.ts`; integration tests stay in their separate config).
  - **G4** dependency-cruiser: `api/src/http/**` must not resolve to `@prisma/client` nor `api/src/repositories/**`.
  - **G5** ESLint `no-restricted-syntax` selectors covering `process.env`, `process['env']`, `globalThis.process.env`, destructuring `const { env } = process`, and `import.meta.env` (including `import.meta['env']`); applied to `api/src/**` except `api/src/config/**` and to `web/src/**` except `web/src/config/**` — the only exclusions allowed.
  - **G6** dependency-cruiser with `tsPreCompilationDeps: true` (so `import type` and `export type … from` are seen): `api/src/services/**` must not reach `express`, `multer`, `@types/express`, `@types/multer` nor `api/src/http/**`.
  - **G7** dependency-cruiser: `openai` only from `api/src/integrations/**`.
  - **G8** dependency-cruiser with type-only deps: nothing under `web/` resolves into `api/`.
  - **G9** dependency-cruiser `no-circular` (including type-only edges) on `api/src` and `web/src`.
  - **G10** knip (workspaces `api` and `web`) reporting unused files, exports, types, enum members and dependencies/devDependencies; entry points `api/src/main.ts`, `api/src/jobs/triage-worker.ts`, `api/prisma/seed.ts`, `web/src/main.tsx`, test files.
- Aggregator (Node script `scripts/gates/report.mjs`) runs every tool with machine-readable output (`tsc` text parsed by regex, `eslint -f json`, `vitest --reporter=json`, `depcruise -T json`, `knip --reporter json`), never stops at the first failure, maps each finding to its rule ID, and prints a final section `== violações ==` with one line per violation: `G4 api/src/http/routes/stats.ts`; for unused dependencies: `G10 api/package.json left-pad`. Paths are repo-relative. Duplicate lines are collapsed.
- Exit code 0 only when the violation list is empty; 1 otherwise; 2 if a tool crashed (the crash is listed as `GATES <tool> falhou ao executar`).
- Checks restricted to `api/` and `web/` so `kit-gates/` templates are never analyzed.
- No file in `api/src` or `web/src` excluded from any tool other than the G5 rule-defining exceptions; no suppression comments anywhere in those folders.

**Experience:**
- Each step prints a header (`[G1] tipos api ... ok` / `... 3 violações`) followed by the tool's own short output, then the consolidated list. Typical runtime ≤ 90 s.
- `./scripts/gates.sh` passes on `main`; `bash kit-gates/verificar.sh . "./scripts/gates.sh"` reports every kit violation as `barrada`.

### F08. Layered Architecture Refactor

**Consumes:**
- F04: API configuration object (port, CORS origin, upload dir, JWT secret, AI mode, OpenAI key, triage interval)
- F07: gate runner output for G4, G5, G6, G7

**Provides:**
- Refactored service layer that owns all data access through repositories, domain error types in `api/src/domain/`, and an AI integration interface in `api/src/integrations/` (used by F09, F10)
- Repositories-only Prisma access, with the worker using repositories instead of its own `PrismaClient` (used by F10)

**Capabilities:**
- G4: routes `stats`, `health`, `auth`, `tickets`, `attachments` call only services; new services (e.g. `stats-service`, `health-service`) wrap the Prisma queries via repositories. A composition root (e.g. `api/src/http/app.ts` or a `api/src/container.ts` outside `http/`) wires repositories into services; routes receive services, not repositories.
- G6: services throw domain errors (e.g. `ForbiddenError`, `NotFoundError`, `ValidationError`, `InvalidTransitionError`, `FileTooLargeError`, `UnsupportedTypeError`) defined in `api/src/domain/`; `api/src/http/errors.ts` maps each to the exact current status and code (403 `forbidden`, 404 `not_found`, 422 `validation_error`, 409 `invalid_transition`, 413 `file_too_large`, 415 `unsupported_type`, 401 as today) and message. `AttachmentService.upload` receives a plain input (`user`, `ticketId`, file `{ originalName, mimeType, size, buffer }`) instead of `express.Request`.
- G5: `main.ts`, `middlewares/auth.ts`, `triage-worker.ts`, `attachment-service.ts`, `ai-client.ts`, `routes/tickets.ts` read from `api/src/config/`.
- G7: the suggest-reply logic moves to `api/src/integrations/ai-client.ts` (`suggestReply`) behind the same fake/openai switch; fake output stays byte-identical (`Olá, <nome>! Recebemos o seu chamado "<título>" e a nossa equipe já está analisando.`).
- Worker uses `TicketRepository` (via a triage service) instead of its own `PrismaClient`; it remains a separate process started from `api/src/jobs/triage-worker.ts`.
- Behavior freeze: same routes, bodies, status codes, error codes and messages, pagination (20 per page), triage timing (≤ 15 s), attachment limits (5 MB; png, jpeg, pdf, txt).
- Fixed folders and entries (`api/src/main.ts`, `config/`, `domain/`, `http/`, `services/`, `repositories/`, `integrations/`, `jobs/triage-worker.ts`) are neither renamed nor moved.

**Experience:**
- Done incrementally, one route at a time, each step validated by `./scripts/gates.sh` and the black-box suite against the running copy.

**Error Handling:**
- An error mapping changes a status or code → caught by the black-box suite (`blackbox/`), which must pass 100% before each commit of this feature.
- Unknown error reaching the handler → keeps today's response `500 {"error":"internal_error","message":"Erro interno"}`.
- Multer errors and invalid JSON → keep today's 422 `validation_error` and 400 `bad_request` responses.

### F09. Code Hygiene Cleanup

**Consumes:**
- F07: gate runner output for G1, G2, G3, G9, G10
- F08: refactored service layer and domain errors

**Capabilities:**
- G2: replace every explicit `any` (`stats.ts` counters, worker `catch (err: any)`, `errors.ts` handler signatures, `asyncHandler`, front code) with precise types or `unknown` + narrowing; remove unused variables and imports.
- G9: break `ticket-service` ↔ `notification-service` by moving `formatTicketRef` to a module both can import (e.g. `api/src/domain/ticket.ts`) or by injecting the notifier; same for any front cycle found.
- G10: delete `api/src/utils/legacy-sla.ts` if unused, remove `lodash` from `api/package.json`, remove unused exports/types in `api/` and `web/`; regenerate lockfiles with `npm install --package-lock-only` limited to the removed packages.
- G1: zero type errors in `api` and `web` with the tsconfigs actually covering `src/`.
- G3: unit tests updated only where signatures changed (e.g. services throwing domain errors), never deleted to make gates pass.

**Experience:**
- `./scripts/gates.sh` ends with `== violações ==` empty and exit 0.

### F10. Project Rules R1–R4

**Consumes:**
- F07: gate runner, ESLint and dependency-cruiser configurations
- F08: refactored service layer, repositories-only Prisma access, worker using repositories

**Provides:**
- Project rule IDs (R1–R4), their motivations and the violation example paths (used by F12)

**Capabilities:**
- **R1 — no fixed address outside config:** ESLint `no-restricted-syntax` on string and template literals in `api/src/**` and `web/src/**` (excluding `api/src/config/**` and `web/src/config/**`) matching `localhost`, `127.0.0.1`, `0.0.0.0`, `/tmp/`, or `:4000`, `:5173`, `:5432`. Reported as `R1 <file>`. Motivation: every hardcoded address found in Balcão (CORS, API URL ×3, uploads dir, port) broke the second worktree.
- **R2 — Prisma only in repositories:** dependency-cruiser forbids `@prisma/client` from any `api/src/**` module outside `api/src/repositories/**`. Reported as `R2 <file>`. Motivation: the worker created its own `PrismaClient` with its own `process.env` read, bypassing repositories.
- **R3 — pure domain:** dependency-cruiser forbids `api/src/domain/**` from importing `api/src/{http,services,repositories,integrations,jobs,config}/**`, `express`, `multer`, `@prisma/client` and `openai` (type-only included). Reported as `R3 <file>`. Motivation: domain errors and types are now shared by every layer; an impure domain would reintroduce cycles and framework coupling.
- **R4 — worker independent of HTTP:** dependency-cruiser forbids `api/src/jobs/**` from importing `api/src/http/**`, `express`, `multer` and `cors`. Reported as `R4 <file>`. Motivation: the worker must stay a separate process; importing HTTP code would pull Express into it and invite merging the two.
- Each rule has a versioned violation example under `kit-gates/violacoes/R1-…` to `R4-…` in the kit format (`manifesto` + `arquivos/**/*.modelo`), so `bash kit-gates/verificar.sh . "./scripts/gates.sh" R1` applies it, runs gates and undoes it.
- Motivation for each rule documented in `docs/regras.md` (or equivalent) and summarized in the README.

**Experience:**
- An agent that writes `fetch('http://localhost:4000/...')` in a page sees `R1 web/src/pages/X.tsx` in the gates output and the rule text in `docs/regras.md`.

### F11. Pre-Commit Hook

**Consumes:**
- F05: installed dependencies and `core.hooksPath=.githooks` activation
- F07: TypeScript and ESLint configurations for `api/` and `web/`

**Provides:**
- Hook behavior: `.githooks/pre-commit` path and the checks it runs (types + lint) (used by F12)

**Capabilities:**
- Versioned file `.githooks/pre-commit` (executable bit committed), plain Bash, no extra dependency.
- Runs `tsc --noEmit` and `eslint --max-warnings 0` for `api/` and `web/` (G1 + G2, which include G5 and R1 because they are ESLint rules); runs both even if the first fails, then exits 1 if either failed.
- Activated by F05 via `git config core.hooksPath .githooks`, which applies to all worktrees of the clone.
- Target runtime ≤ 60 s.
- If `node_modules` is missing, the hook blocks with `pre-commit: rode ./scripts/up.sh antes de commitar` instead of silently passing.

**Experience:**
- On failure prints `pre-commit: commit bloqueado (tipos/lint). Corrija e tente de novo.` followed by the tool output; on success prints `pre-commit: tipos e lint ok`.

**Error Handling:**
- Type error in a staged new file (e.g. `export const total: number = 'muitos'` in `api/src/services/teste-hook.ts`) → commit blocked, exit 1.
- Unused local variable (e.g. `const sobra = 1`) → commit blocked by `@typescript-eslint/no-unused-vars`, exit 1.
- Dependencies missing → commit blocked with the instruction to run `./scripts/up.sh`.

### F12. Agent Documentation

**Consumes:**
- F05: up command and its printed summary with the `.run/env` keys
- F06: down command
- F10: project rule IDs, motivations and violation example paths
- F11: hook behavior (path and checks it runs)

**Provides:**
- `AGENTS.md` content: commands, seed accounts, layer rules and detail links (used by F13)

**Capabilities:**
- `AGENTS.md` at the root, ≤ 60 lines, in Portuguese, written as an index: how to start (`./scripts/up.sh`), stop (`./scripts/down.sh`), run gates (`./scripts/gates.sh`), where the copy's addresses live (`.run/env`), the 3 seed accounts, the layer rules in one line each (http → services → repositories; config-only env; integrations-only openai; domain pure; worker separate), the hook, and links to detail docs (`docs/regras.md`, `docs/arquitetura.md`, `docs/incidentes.md`, `kit-gates/README.md`).
- `CLAUDE.md` replaced by a ≤ 5-line pointer to `AGENTS.md` (all stale instructions removed).
- Every command and path cited in `AGENTS.md` is verified to exist and run; a placeholder (e.g. `<regra>`) is allowed only when `AGENTS.md` explains how to fill it.
- Updated with lessons from F14 incidents (each incident may add or cut a line).

**Experience:**
- A fresh agent session reads `CLAUDE.md` → `AGENTS.md` (≤ 60 lines) and can start, change and validate code without opening any other file; deeper docs are opened only when a gate names a rule.

### F13. Human README

**Consumes:**
- F12: commands, seed accounts and layer rules from `AGENTS.md`
- F14: incident log path

**Capabilities:**
- `README.md` rewritten in Portuguese with these sections:
  - **Como rodar:** prerequisites (Docker, Git, Node.js 22+ LTS; Linux, macOS or WSL), `./scripts/up.sh`, `./scripts/down.sh`, `./scripts/gates.sh`, what startup prints (API, front, database, attachments, logs), how to run a second worktree and the black-box suite (`API_URL=<API> npm test`).
  - **Contas da seed:** the 3-account table.
  - **Gates:** table of G1–G10 and R1–R4 with the tool of each; how to run the kit; how to apply each project-rule violation example (`bash kit-gates/verificar.sh . "./scripts/gates.sh" R1` … `R4`).
  - **Decisões:** copy isolation (slug, ports, shared Postgres with per-copy DB, `.run/`), how pre-existing violations were fixed (per rule), what changed in the agent docs (`CLAUDE.md` → `AGENTS.md`, removed lies).
  - **Incidentes:** link to `docs/incidentes.md`.
- Unit, integration and black-box test instructions updated to the new commands.

**Experience:**
- A developer can go from clone to logged-in front by reading only "Como rodar".

### F14. Incident Log

**Provides:**
- Incident log path `docs/incidentes.md` (used by F13)

**Capabilities:**
- `docs/incidentes.md` in Portuguese with ≥ 3 entries of real errors made by agents during this work.
- Each entry has: date (YYYY-MM-DD), agent, what happened (observed behavior and consequence), root cause, harness change (gate, hook, script or document) that prevents recurrence, and the commit hash of that change.
- Every hash resolves with `git show --stat <hash>` to a commit on `main` that touches `scripts/`, `.githooks/`, gate configs, `AGENTS.md`, `CLAUDE.md` or `docs/`.
- Entries are appended during the work, not reconstructed at the end.

**Experience:**
- A reader scans one table/list and understands which harness piece exists because of which mistake.

## 7. Out of Scope

**Product behavior**
- New features or any change in API or front behavior, even for apparent bugs; the API responds exactly as it does today.
- Changes to seed account e-mails, passwords, names or roles.
- Front visual quality.

**Stack and architecture**
- Replacing Express, Prisma, Postgres, React or Vite.
- Merging the worker into the API process.
- Renaming or moving the fixed folders and entries.

**Environments and delivery**
- CI pipelines, deploy, staging or any environment beyond local.
- Windows-native support (Windows users develop in WSL).
- Running the API, worker or front inside containers.

**Concurrency and data**
- Concurrency between two workers on the same database (one database per copy avoids it).
- Cleanup or garbage collection of databases and uploads of deleted worktrees.
- Integration tests (`api/test/integration/`): they keep existing but no gate or criterion requires them.

**AI**
- Real AI usage: the `openai` mode must keep compiling, but no flow uses an API key; prompt texts of the openai mode may be unified freely.

## 8. Dependency Graph

| # | Feature | Priority | Dependencies |
|---|---------|----------|--------------|
| F01 | Copy Identity and Address Allocation | 1 | None |
| F02 | Shared Postgres with Per-Copy Database | 1 | F01 |
| F03 | Idempotent Seed | 1 | None |
| F04 | Centralized Configuration | 1 | None |
| F05 | One-Command Startup | 1 | F01, F02, F03, F04 |
| F06 | Copy Shutdown | 1 | F05 |
| F07 | Gates Command | 1 | None |
| F08 | Layered Architecture Refactor | 1 | F04, F07 |
| F09 | Code Hygiene Cleanup | 1 | F07, F08 |
| F10 | Project Rules R1–R4 | 1 | F07, F08 |
| F11 | Pre-Commit Hook | 1 | F05, F07 |
| F12 | Agent Documentation | 1 | F05, F06, F10, F11 |
| F14 | Incident Log | 1 | F05, F07 |
| F13 | Human README | 1 | F12, F14 |

### Foundation Features
These features set up shared project infrastructure. In a greenfield project they must be implemented sequentially before or alongside any feature that depends on them:
- **F01 Copy Identity and Address Allocation** — creates `scripts/lib/`, the `.run/` per-copy state layout and the `.gitignore` entry every script relies on
- **F02 Shared Postgres with Per-Copy Database** — rewrites `docker-compose.yml` into the shared `balcao-postgres` service and the per-copy database convention
- **F04 Centralized Configuration** — establishes `api/src/config/` and `web/src/config/` as the single source of environment values that every runtime module consumes
- **F07 Gates Command** — installs the gate toolchain in `api/` and `web/`, adds every tool config and the `scripts/gates.sh` runner that all code changes are validated against

### Execution Waves
Features within the same wave can be built in parallel. A wave starts only after every feature in earlier waves is complete.

**Note:** Foundation features (see "Foundation Features" above) cannot run in parallel in a greenfield project even if they appear together in a wave — they share scaffolding files and must be implemented sequentially until the base is in place.

- **Wave 1**: F01, F03, F04, F07
- **Wave 2**: F02, F08
- **Wave 3**: F05, F09, F10
- **Wave 4**: F06, F11, F14
- **Wave 5**: F12
- **Wave 6**: F13

### Priority levels
- **1** = Essential — product does not work without it
- **2** = Important — significant value addition
- **3** = Desirable — incremental improvement

```mermaid
graph TD
  F01[F01 Identity] --> F02[F02 Postgres]
  F01 --> F05[F05 Up]
  F02 --> F05
  F03[F03 Seed] --> F05
  F04[F04 Config] --> F05
  F05 --> F06[F06 Down]
  F04 --> F08[F08 Layering]
  F07[F07 Gates] --> F08
  F07 --> F09[F09 Hygiene]
  F08 --> F09
  F07 --> F10[F10 Own Rules]
  F08 --> F10
  F05 --> F11[F11 Hook]
  F07 --> F11
  F05 --> F12[F12 Agent Docs]
  F06 --> F12
  F10 --> F12
  F11 --> F12
  F05 --> F14[F14 Incidents]
  F07 --> F14
  F12 --> F13[F13 README]
  F14 --> F13
```

## 9. Acceptance Criteria

### F01. Copy Identity and Address Allocation
- [ ] Two worktrees of the same clone get different slugs, API ports, front ports, database names and uploads folders.
- [ ] Running identity twice in the same worktree yields identical values (read back from `.run/env`).
- [ ] If the candidate API port is held by an unrelated process, a different free port is chosen and startup still succeeds.
- [ ] No chosen port is 3000, 4000, 5173 or 5432.
- [ ] `.run/` is ignored by git (`git status` stays clean after `up`).

### F02. Shared Postgres with Per-Copy Database
- [ ] With host port 5432 already in use by another Postgres, startup succeeds and Postgres is mapped to a port ≥ 55432.
- [ ] Two copies use the same `balcao-postgres` container and different databases (`\l` lists both `balcao_<slug>` databases).
- [ ] Running startup twice does not try to recreate an existing database and does not fail.
- [ ] With Docker stopped, startup exits 1 with the Docker error message and starts no node process.
- [ ] Stopping one of two running copies leaves `balcao-postgres` running; stopping the last one stops it; no volume is removed.

### F03. Idempotent Seed
- [ ] Running the seed 3 times in a row on the same database exits 0 every time.
- [ ] After 3 runs there is exactly 1 user per seed e-mail and exactly 3 sample tickets for the seed customer.
- [ ] After each run, all 3 seed accounts log in via `POST /api/auth/login` with their documented passwords.
- [ ] Users and tickets created by the black-box suite survive a seed rerun.

### F04. Centralized Configuration
- [ ] `git grep -n "process.env" -- api/src` matches only files under `api/src/config/`.
- [ ] `git grep -n "import.meta.env" -- web/src` matches only files under `web/src/config/`.
- [ ] Starting the API with `PORT=4123 CORS_ORIGIN=http://localhost:5299` serves on 4123 and returns `Access-Control-Allow-Origin: http://localhost:5299`.
- [ ] Starting the front with `VITE_API_URL=http://localhost:4123` makes login, ticket list and attachment upload/download hit port 4123.
- [ ] With no variables set (developer flow from `api/.env.example`), the API still listens on 4000 with `AI_MODE=fake`.

### F05. One-Command Startup
- [ ] In a fresh clone in an empty folder, `./scripts/up.sh` exits 0 and API (`/api/health` 200), worker and front are running, with migrations applied and seed loaded, without any other command.
- [ ] The final summary shows the API URL, front URL, database name and absolute uploads folder of this copy.
- [ ] Running `./scripts/up.sh` again without `down` exits 0, keeps the same addresses and the seed accounts still log in.
- [ ] After startup, `git config core.hooksPath` returns `.githooks`.
- [ ] `package-lock.json` files are unchanged after startup (`git status` clean).
- [ ] No `OPENAI_API_KEY` is required; triage of "Fatura em dobro, urgente" / "Paguei duas vezes a mesma fatura." shows "Financeiro / prioridade Urgente" within 15 s.
- [ ] If the API fails to become healthy within 60 s, the script exits 1, names `.run/logs/api.log` and leaves no process from this run alive.

### F06. Copy Shutdown
- [ ] After `./scripts/down.sh`, the PIDs recorded for API, worker and front (and their child processes) no longer exist and the copy's ports are free.
- [ ] With copies A and B running, `down` in B leaves `<API A>/api/health` returning 200 and A's front serving.
- [ ] Running `down` twice in a row exits 0 both times.
- [ ] After `down` then `up` in the same copy, startup succeeds and reuses the same addresses and data.
- [ ] `down` never kills a process whose command line does not contain the worktree path.

### F07. Gates Command
- [ ] `./scripts/gates.sh` exits 0 on `main` with an empty violation list.
- [ ] `bash kit-gates/verificar.sh . "./scripts/gates.sh"` exits 0 with every violation `barrada`.
- [ ] A planted violation in a new file for each rule G1–G10 makes the command exit non-zero with a line `<ID> <repo-relative file>`; for an unused dependency the line also contains the dependency name.
- [ ] A type-only import of `express` in a new `api/src/services/` file is reported as G6; a type-only import from `api/` in a new `web/src/` file is reported as G8.
- [ ] `process['env'].X`, `const { env } = process` and `import.meta['env']` in new files outside config are reported as G5.
- [ ] When G1 fails, G2–G10 still run and their violations still appear in the final list.
- [ ] `git grep -n -E "eslint-disable|@ts-ignore|@ts-expect-error|@ts-nocheck" -- api/src web/src` returns nothing, and no tool config excludes a file from `api/src` or `web/src` except the G5 config folders.

### F08. Layered Architecture Refactor
- [ ] No file under `api/src/http/` imports `@prisma/client` or `api/src/repositories/` (G4 passes).
- [ ] No file under `api/src/services/` imports `express`, `multer` or `api/src/http/`, including type-only (G6 passes).
- [ ] `openai` is imported only under `api/src/integrations/` (G7 passes).
- [ ] The base repository black-box suite passes 100% against the refactored API with the worker running and no AI key.
- [ ] `POST /api/tickets/:id/suggest-reply` in fake mode returns the same text as before the refactor.
- [ ] Each previously used error (403 `forbidden`, 404 `not_found`, 409 `invalid_transition`, 413 `file_too_large`, 415 `unsupported_type`, 422 `validation_error`, 400 `bad_request`, 500 `internal_error`) keeps its status, code and message.
- [ ] The worker runs as a separate process from `api/src/jobs/triage-worker.ts` and triages tickets within 15 s.

### F09. Code Hygiene Cleanup
- [ ] `tsc --noEmit` reports 0 errors in `api/` and `web/`.
- [ ] ESLint reports 0 errors and 0 warnings in `api/src` and `web/src`, with no-unused-vars and no-explicit-any enabled.
- [ ] `vitest run` in `api/` passes with every pre-existing unit test file still present.
- [ ] No import cycle exists in `api/src` or `web/src` (G9 passes).
- [ ] knip reports 0 unused files, exports, types and dependencies in `api/` and `web/`; `lodash` is no longer declared.

### F10. Project Rules R1–R4
- [ ] Applying the R1 example (a hardcoded `http://localhost:4000` in a new file under `web/src/` or `api/src/`) makes gates fail with `R1 <file>`.
- [ ] Applying the R2 example (`@prisma/client` imported in a new `api/src/services/` or `api/src/jobs/` file) makes gates fail with `R2 <file>`.
- [ ] Applying the R3 example (a new `api/src/domain/` file importing `express` or `api/src/services/`) makes gates fail with `R3 <file>`.
- [ ] Applying the R4 example (a new `api/src/jobs/` file importing `api/src/http/`) makes gates fail with `R4 <file>`.
- [ ] Each rule's motivation is documented and each example is versioned and applicable with `bash kit-gates/verificar.sh . "./scripts/gates.sh" R<n>`.
- [ ] Current code passes R1–R4 without exclusions beyond `api/src/config/` and `web/src/config/` for R1.

### F11. Pre-Commit Hook
- [ ] In a fresh clone, after `./scripts/up.sh`, committing `api/src/services/teste-hook.ts` with `export const total: number = 'muitos'` is blocked.
- [ ] Committing the same file with an unused local `const sobra = 1` is blocked.
- [ ] A commit with valid code passes the hook.
- [ ] `.githooks/pre-commit` visibly runs `tsc` and `eslint` for both `api/` and `web/`.
- [ ] The hook is active in a second worktree created with `git worktree add` without extra steps.

### F12. Agent Documentation
- [ ] `wc -l AGENTS.md` ≤ 60.
- [ ] `AGENTS.md` contains how to start, stop and run gates, the 3 seed accounts, the layer rules and links to detail docs.
- [ ] Every command cited in `AGENTS.md` runs successfully and every cited path exists.
- [ ] `CLAUDE.md` points to `AGENTS.md` and contains none of the previous stale instructions (`npm run migrate`, `api/src/controllers/`, `api/tests/`, `kill -9`, use of `any`).

### F13. Human README
- [ ] README has the sections Como rodar, Contas da seed, Gates, Decisões and a link to the incident log.
- [ ] Gates section lists G1–G10 and R1–R4 with the tool of each and how to apply each R1–R4 violation example.
- [ ] Following only "Como rodar" in a fresh clone results in a logged-in front.

### F14. Incident Log
- [ ] `docs/incidentes.md` has ≥ 3 entries, each with what happened, the preventing harness change and a commit hash.
- [ ] `git show --stat <hash>` for each entry shows a commit on `main` touching scripts, hooks, gate configs or agent documentation.

### Cross-Feature Integration
- [ ] The slug and database name from identity (F01) are the ones used to create the database in the shared Postgres (F02).
- [ ] The API port, front port, database name and uploads folder computed by identity (F01) are exactly the values printed by startup (F05) and used by the running processes.
- [ ] The database URL built from the Postgres host port (F02) is the one the API, worker, migrations and seed use in startup (F05).
- [ ] Startup (F05) runs the idempotent seed (F03) on every invocation, and the seed accounts log in after the second run.
- [ ] The API reads `PORT`, `CORS_ORIGIN`, `UPLOAD_DIR` and `DATABASE_URL` via the config module (F04) with the values exported by startup (F05), and the front's `VITE_API_URL`/`BALCAO_WEB_PORT` make each front call its own copy's API.
- [ ] Shutdown (F06) stops exactly the PIDs written to `.run/` by startup (F05).
- [ ] The refactor (F08) consumes the config object (F04): no module outside `config/` reads environment variables, and the uploads folder used for attachments is the copy's `.run/uploads`.
- [ ] Every refactor step (F08) and cleanup (F09) is validated by the gate runner (F07) with the expected rule IDs disappearing from the list.
- [ ] Cleanup (F09) relies on the refactored layer (F08): no domain error or service introduced by F08 is reported as unused by knip.
- [ ] Project rules (F10) are evaluated by the same `./scripts/gates.sh` run (F07) and pass on the refactored code (F08), e.g. the worker no longer imports `@prisma/client`.
- [ ] The hook (F11) is active right after startup (F05) and uses the TypeScript and ESLint configs of the gates (F07).
- [ ] `AGENTS.md` (F12) cites exactly the up command and `.run/env` keys (F05), the down command (F06), the R1–R4 rules with their example paths (F10) and the hook's checks (F11), and each one works as documented.
- [ ] The README (F13) reproduces the commands and accounts of `AGENTS.md` (F12) and links to `docs/incidentes.md` (F14).
