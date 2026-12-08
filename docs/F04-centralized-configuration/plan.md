# Implementation Plan: Centralized Configuration

**Prerequisites:**
- Node.js 22+ with `api/` and `web/` dependencies installed (`zod`, `vitest`, `vite` and `typescript` already declared; no new dependencies)
- A Postgres 16 database with all migrations applied, reachable through `DATABASE_URL`, to run the API and the worker while checking the feature
- No schema change and no new migration

### Stage 1: API configuration module

**1. Config schema and loader** - Replace the minimal `api/src/config/env.ts` with the full zod schema of spec §5: every API variable with its default, empty values treated as unset, and a pure `loadConfig` that throws the `Configuração inválida:` message listing each failing variable (spec §3). Export the typed `config` object built from the process environment.

**2. Config unit tests** - Add `api/src/config/env.test.ts` covering defaults, overrides, empty values, each invalid-value rule and the multi-variable error message (spec §6).

### Stage 2: API consumers

**3. Swap the API reads** - Replace every `process.env` read in `api/src/` outside `config/` (entry point, auth middleware, tickets route, attachment service, AI client, worker, shared Prisma client) with the matching `config` key, and set the CORS origin in the Express app from `config.corsOrigin`. Keep every default, log line and response unchanged (spec §2, §4).

**4. Environment template** - Add `CORS_ORIGIN` to `api/.env.example` so the file lists every variable the config reads, keeping the existing values and `DATABASE_URL_TEST` (spec §3).

### Stage 3: Front configuration

**5. Front config module** - Create `web/src/config/env.ts` as the only reader of `import.meta.env`, exporting `apiUrl` with the `http://localhost:4000` default (spec §3).

**6. Front consumers** - Make `web/src/api/client.ts`, `web/src/api/tickets.ts` and `web/src/pages/TicketDetailPage.tsx` build every API URL from `apiUrl`, with no other change in behavior (spec §4).

**7. Dev server port** - Make `web/vite.config.ts` read `BALCAO_WEB_PORT` (default 5173) and keep `strictPort: true` (spec §3, §5).
