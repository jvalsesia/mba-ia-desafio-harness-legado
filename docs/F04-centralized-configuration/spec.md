# Spec: Centralized Configuration

**Complexity:** simple

## 1. Technical Overview

**What:** Make `api/src/config/` and `web/src/config/` the only places that read environment variables. On the API side, `api/src/config/env.ts` validates every variable with zod once, at import time, and exports a typed `config` object (`port`, `corsOrigin`, `databaseUrl`, `jwtSecret`, `uploadDir`, `aiMode`, `openaiApiKey`, `triageIntervalMs`, `nodeEnv`). Every module that reads `process.env` today (`main.ts`, `app.ts`, the auth middleware, the attachment service, the AI client, the tickets route and the triage worker) reads `config` instead. On the front side, `web/src/config/env.ts` is the only reader of `import.meta.env` and exports `apiUrl`. `web/vite.config.ts` reads `BALCAO_WEB_PORT`. `api/.env.example` lists every variable the config reads.

**Why:** Today `process.env` is read in 8 places in `api/src/` (each with its own inline default) and `import.meta.env` in 3 places in `web/src/`. The CORS origin and the front port are hard-coded to `localhost:5173`. That makes it impossible to point one copy of the system at its own addresses (F05) and gives an agent no single place to add a setting. The layered refactor (F08) and the gate that forbids environment reads outside `config/` (G5, F07) both assume this centralization exists.

**Scope:**

**Included:**
- API config module with zod validation and defaults that preserve today's behavior: `PORT=4000`, `CORS_ORIGIN=http://localhost:5173`, `JWT_SECRET=dev-secret`, `UPLOAD_DIR=/tmp/balcao/uploads`, `AI_MODE=fake`, `TRIAGE_INTERVAL_MS=2000`, `NODE_ENV=development`, `DATABASE_URL=postgresql://balcao:balcao@localhost:5432/balcao`. `OPENAI_API_KEY` has no default (optional).
- Replacement of every `process.env` read in `api/src/` outside `config/` by the config object.
- CORS origin taken from `config.corsOrigin` instead of the literal in `app.ts`.
- Front config module exporting `apiUrl` (from `VITE_API_URL`, default `http://localhost:4000`), consumed by `web/src/api/client.ts`, `web/src/api/tickets.ts` and `web/src/pages/TicketDetailPage.tsx`.
- `web/vite.config.ts` reading `BALCAO_WEB_PORT` (default 5173) with `strictPort: true`.
- `api/.env.example` updated with every variable the config reads, including `CORS_ORIGIN`.
- Unit tests of the config loader.
- Output contracts (provided to F05 and F08): the variable names above and the `config` object.

**Excluded (owned elsewhere):**
- Computing and exporting the per-copy values (ports, database URL, uploads folder) (F01, F02, F05). F04 only reads them.
- The gate that mechanically forbids environment reads outside `config/` (G5, F07).
- Moving or restructuring modules to the layered architecture (F08). F04 only swaps the reads in place.
- Changing how npm scripts load `api/.env` (`--env-file=.env` stays). `npm run dev`, `start`, `worker` and `seed` keep working for developers who create `api/.env`.
- `DATABASE_URL_TEST`, read by `api/vitest.integration.config.mts` (outside `src/`), and the `env("DATABASE_URL")` reference in `schema.prisma`.
- Any change in HTTP responses, in the AI classification rules or in the OpenAI prompts.

## 2. Architecture Impact

Affected components:
- `api/src/config/env.ts` (modified): full schema, `loadConfig`, `config`.
- `api/src/config/env.test.ts` (new): unit tests of `loadConfig`.
- `api/src/main.ts`, `api/src/http/app.ts`, `api/src/http/middlewares/auth.ts`, `api/src/http/routes/tickets.ts`, `api/src/services/attachment-service.ts`, `api/src/integrations/ai-client.ts`, `api/src/jobs/triage-worker.ts`, `api/src/repositories/prisma.ts` (modified): consume `config`.
- `api/.env.example` (modified).
- `web/src/config/env.ts` (new), `web/src/api/client.ts`, `web/src/api/tickets.ts`, `web/src/pages/TicketDetailPage.tsx` (modified): consume `apiUrl`.
- `web/vite.config.ts` (modified): `BALCAO_WEB_PORT`.
- No schema change and no migration.

```mermaid
graph TD
    ENV["process environment"] -->|"parse once at import"| C["api/src/config/env.ts (config)"]
    DOTENV["api/.env (optional, via npm scripts)"] --> ENV
    C --> M["main.ts: port"]
    C --> A["http/app.ts: corsOrigin"]
    C --> AU["middlewares/auth.ts: jwtSecret"]
    C --> AS["services/attachment-service.ts: uploadDir"]
    C --> AI["integrations/ai-client.ts and routes/tickets.ts: aiMode, openaiApiKey"]
    C --> P["repositories/prisma.ts: databaseUrl, nodeEnv"]
    C --> W["jobs/triage-worker.ts: databaseUrl, triageIntervalMs"]
    VENV["import.meta.env.VITE_API_URL"] --> WC["web/src/config/env.ts (apiUrl)"]
    WC --> WCL["api/client.ts, api/tickets.ts, TicketDetailPage.tsx"]
    BP["BALCAO_WEB_PORT"] --> VC["web/vite.config.ts (strictPort)"]
    F05["scripts/up.sh (F05)"] -.->|"exports variables"| ENV
    F05 -.->|"exports variables"| VENV
    F05 -.-> BP
```

## 3. Technical Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-off |
|----------|----------------|----------------------|-----------|
| Module layout | Single file `api/src/config/env.ts`. It exports `config` (the typed object) and `loadConfig(source)` (pure: takes a plain object, returns the config or throws). `config = loadConfig(process.env)`. The old `env` export is removed and `repositories/prisma.ts` moves to `config` | Split into several files under `config/` | One file is enough for 9 values and is what the PRD names. `loadConfig` being pure makes it unit-testable without touching `process.env` or re-importing the module |
| `DATABASE_URL` (interview) | Default `postgresql://balcao:balcao@localhost:5432/balcao`, the value in `.env.example`. The config never fails because a variable is missing | Keep it required and give `vitest.config.mts` a dummy `DATABASE_URL` | `attachment-service.ts` and `ai-client.ts` now import the config, and their unit tests run without a database or `.env` (clone limpo). Requiring the variable would break `npm test` there. F05 always passes the copy's URL, so the default only matters for today's manual flow |
| Invalid and empty values (interview) | Empty string counts as unset and takes the default (same as today's `process.env.X \|\| default`). An invalid value makes `loadConfig` throw, so the process exits with code 1 at startup. Rules: `PORT` integer 1–65535, `TRIAGE_INTERVAL_MS` positive integer, `AI_MODE` in `fake` or `openai`, `CORS_ORIGIN` a valid URL, `NODE_ENV` in `development`, `test` or `production`, `JWT_SECRET`, `UPLOAD_DIR` and `DATABASE_URL` non-empty | Only coerce types and accept any `AI_MODE` string, treating everything but `openai` as fake | The only behavior change is that a clearly wrong setting stops being accepted silently (for example `AI_MODE=gpt` used to behave as fake). With every variable absent or empty, behavior is identical to today |
| Error message on invalid config | One `Error` whose message starts with `Configuração inválida:` and lists one `<VARIABLE>: <reason>` line per failing variable (zod issue path and message) | Print the raw zod error | An agent reading the log sees which variable to fix without decoding a zod issue tree |
| Naming | Keys are camelCase of the variable (`PORT`→`port`, `CORS_ORIGIN`→`corsOrigin`, `DATABASE_URL`→`databaseUrl`, `JWT_SECRET`→`jwtSecret`, `UPLOAD_DIR`→`uploadDir`, `AI_MODE`→`aiMode`, `OPENAI_API_KEY`→`openaiApiKey`, `TRIAGE_INTERVAL_MS`→`triageIntervalMs`, `NODE_ENV`→`nodeEnv`) | Keep the upper-case names | Matches the Provides block of the PRD, which F08 consumes |
| `OPENAI_API_KEY` | Optional string, `undefined` when unset or empty. No rule that requires it when `AI_MODE=openai` | Fail at startup when `AI_MODE=openai` has no key | No behavior change. The OpenAI mode only has to keep compiling (PRD Out of Scope) |
| CORS origin | `cors({ origin: config.corsOrigin })`, a single origin used verbatim. The value must have no trailing slash, because browsers send `Origin` without one | Allow a list of origins | One copy has exactly one front (PRD Experience: each front can only talk to its own API) |
| Worker database client | The worker keeps its own `PrismaClient` and only swaps its two reads (`databaseUrl`, `triageIntervalMs`) | Reuse `repositories/prisma.ts` from the worker | Structural changes to the worker are F08/F10's scope (R1: the worker must not import `@prisma/client`). F04 stays a mechanical swap |
| Read time | `config` is evaluated once when the module is first imported. Modules that used to read lazily (`ai-client.ts`, `tickets.ts`) read `config.aiMode` per call, which is the same value | Re-read on every call | Nothing changes the environment after startup. A single evaluation is what makes invalid values fail fast |
| Front validation | `web/src/config/env.ts` uses a plain default (`import.meta.env.VITE_API_URL \|\| 'http://localhost:4000'`), no zod | Add zod to `web/` | The PRD asks for zod on the API only, and CLAUDE.md forbids adding libraries without asking. One string with one default needs no schema |
| Front port | `web/vite.config.ts` reads `process.env.BALCAO_WEB_PORT`, converts it to a number, defaults to 5173, keeps `strictPort: true` | Read it through Vite's `loadEnv` | Vite config runs in Node, so the plain read is enough. The file is outside `web/src`, so G5 does not apply |
| `.env.example` | Add `CORS_ORIGIN=http://localhost:5173`. The existing variables keep their values. `DATABASE_URL_TEST` stays because the integration test config reads it | Rewrite the file | The file already lists the other 7 variables the config reads |

## 4. Component Overview

**Backend:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `api/src/config/env.ts` | Modified | Single reader of `process.env` | Zod schema with defaults, empty string → unset, `loadConfig(source)`, error message formatting, `config` export |
| `api/src/config/env.test.ts` | New | Unit tests | Defaults, overrides, empty values, invalid values, error message content |
| `api/src/main.ts` | Modified | API entry | Listen on `config.port` |
| `api/src/http/app.ts` | Modified | Express app | `cors({ origin: config.corsOrigin })` |
| `api/src/http/middlewares/auth.ts` | Modified | JWT signing and verification | Use `config.jwtSecret` |
| `api/src/http/routes/tickets.ts` | Modified | Suggest-reply route | Use `config.aiMode` and `config.openaiApiKey` |
| `api/src/services/attachment-service.ts` | Modified | Attachment storage | Use `config.uploadDir` |
| `api/src/integrations/ai-client.ts` | Modified | Classification and suggestion | Use `config.aiMode` and `config.openaiApiKey` |
| `api/src/repositories/prisma.ts` | Modified | Shared Prisma client | Use `config.databaseUrl` and `config.nodeEnv` |
| `api/src/jobs/triage-worker.ts` | Modified | Triage worker | Use `config.databaseUrl` and `config.triageIntervalMs` |
| `api/.env.example` | Modified | Developer template | Add `CORS_ORIGIN` |

**Frontend:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `web/src/config/env.ts` | New | Single reader of `import.meta.env` | Export `apiUrl` |
| `web/src/api/client.ts` | Modified | Shared fetch wrapper | Build URLs from `apiUrl` |
| `web/src/api/tickets.ts` | Modified | Ticket calls | Attachment upload URL from `apiUrl` |
| `web/src/pages/TicketDetailPage.tsx` | Modified | Ticket detail | Attachment download URL from `apiUrl` |
| `web/vite.config.ts` | Modified | Vite dev server | Port from `BALCAO_WEB_PORT`, `strictPort: true` |

## 5. Configuration Contract

**API variables (read only by `api/src/config/env.ts`):**

| Variable | `config` key | Type and rule | Default |
|---|---|---|---|
| `PORT` | `port` | integer 1–65535 | `4000` |
| `CORS_ORIGIN` | `corsOrigin` | URL string | `http://localhost:5173` |
| `DATABASE_URL` | `databaseUrl` | non-empty string | `postgresql://balcao:balcao@localhost:5432/balcao` |
| `UPLOAD_DIR` | `uploadDir` | non-empty string | `/tmp/balcao/uploads` |
| `JWT_SECRET` | `jwtSecret` | non-empty string | `dev-secret` |
| `AI_MODE` | `aiMode` | `fake` or `openai` | `fake` |
| `OPENAI_API_KEY` | `openaiApiKey` | optional string | none (`undefined`) |
| `TRIAGE_INTERVAL_MS` | `triageIntervalMs` | positive integer | `2000` |
| `NODE_ENV` | `nodeEnv` | `development`, `test` or `production` | `development` |

**Front variables:**

| Variable | Read in | Exposed as | Default |
|---|---|---|---|
| `VITE_API_URL` | `web/src/config/env.ts` | `apiUrl` | `http://localhost:4000` |
| `BALCAO_WEB_PORT` | `web/vite.config.ts` | dev server port | `5173` |

**Error handling:**

| Condition | Behavior |
|-----------|----------|
| Any API variable has an invalid value | Importing the config throws `Configuração inválida:` followed by one `<VARIABLE>: <reason>` line per failing variable. The process (API, worker or a test importing the config) exits with code 1 before listening or touching the database |
| A variable is set to an empty string | Treated as unset. The default applies |
| `BALCAO_WEB_PORT` is not an integer 1–65535 | Not validated. The front falls back to 5173 |
| `BALCAO_WEB_PORT` is already in use | Vite exits with an error and does not pick another port (`strictPort`), as today |

## 6. Testing Strategy

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `api/src/config/env.test.ts` | Unit (Vitest, no database) | `loadConfig` | Every variable's default, override, empty value and invalid value |

Run with `cd api && npm test`. The suite calls `loadConfig` with plain objects and never mutates `process.env`.

**Test functions** (names in Portuguese, following the existing tests):

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `sem variáveis usa os padrões de hoje` | `loadConfig({})` | `port` 4000, `corsOrigin` `http://localhost:5173`, `jwtSecret` `dev-secret`, `uploadDir` `/tmp/balcao/uploads`, `aiMode` `fake`, `triageIntervalMs` 2000, `nodeEnv` `development`, `openaiApiKey` undefined, `databaseUrl` the `.env.example` value |
| `variáveis definidas substituem os padrões` | Every variable set | Each `config` key carries the given value, with `port` and `triageIntervalMs` as numbers |
| `variável vazia conta como ausente` | `PORT`, `CORS_ORIGIN`, `OPENAI_API_KEY` set to `''` | Defaults for the first two, `openaiApiKey` undefined |
| `PORT inválida falha` | `PORT` `abc`, `0` and `70000` | Throws. The message starts with `Configuração inválida:` and names `PORT` |
| `AI_MODE desconhecido falha` | `AI_MODE=gpt` | Throws and names `AI_MODE` |
| `CORS_ORIGIN que não é URL falha` | `CORS_ORIGIN=localhost5299` | Throws and names `CORS_ORIGIN` |
| `TRIAGE_INTERVAL_MS inválido falha` | `0`, `-5` and `1.5` | Throws and names `TRIAGE_INTERVAL_MS` |
| `lista todas as variáveis inválidas` | `PORT=abc` and `AI_MODE=gpt` together | One error message naming both variables |

**Frontend and structure checks (no test files):** the front has no test runner and none is added. The two structural rules (no `process.env` in `api/src/` outside `config/`, no `import.meta.env` in `web/src/` outside `config/`) are checked with `git grep` and later enforced by G5 (F07). The type-check and build gates (`tsc --noEmit` in `api/` and `web/`, `npm run build` in `web/`) cover the front changes.

## Assumptions and PRD Traceability

**Decisions taken in the interview:**
- Quality gates: API unit tests (`cd api && npm test`), API type-check (`cd api && npx tsc --noEmit`), front type-check (`cd web && npx tsc --noEmit`) and front build (`cd web && npm run build`). Integration tests, ESLint and dependency-cruiser are not gates for F04 (PRD Out of Scope and F07).
- `DATABASE_URL` has a default (the `.env.example` value), so the config never fails on a missing variable and `npm test` runs without `.env`.
- Empty values count as unset. Invalid values fail at startup with the variable named. This is the one deliberate behavior change.
- The Core/Full scope question was skipped: the PRD does not split F04 into Core and Full Scope.

**Defaulted decisions:**
- The project is greenfield for Foundations (F01, F02 and F07 are not implemented). F04 is itself a Foundation feature, so it proceeds without warning.
- The config is one file (`api/src/config/env.ts`) and `loadConfig` is pure, for testability.
- The old `env` export is removed. Its only consumer, `repositories/prisma.ts`, moves to `config`.
- `OPENAI_API_KEY` is not required when `AI_MODE=openai` (no behavior change).
- The worker keeps its own Prisma client. Reshaping it is F08/F10's scope.
- The front config does not use zod (not a dependency of `web/`; adding libraries needs approval).
- `CORS_ORIGIN` is used verbatim as one origin. A trailing slash would not match the browser's `Origin` header, and the config does not normalize it.
- The CORS origin default stays `http://localhost:5173`, the value hard-coded today, so a developer who sets nothing sees no change.
- `npm run dev` keeps `--env-file=.env`. Developers without `api/.env` can export variables in the shell or let F05 do it.
- The stale `CLAUDE.md` mentions of `api/tests/`, `app.ts` route registration and `npm run migrate` are ignored. The real conventions (`api/src/**/*.test.ts` for unit tests, `api/src/http/`, `prisma migrate deploy`) are followed.
- Fixture convention for the contract (greenfield for static files): `api/test/fixtures/`, next to the existing `api/test/integration/`.

**PRD block → spec section:**

| PRD block | Spec destination |
|---|---|
| Provides (config object, API variables, front variables) | §1 Scope (output contracts), §5 Configuration Contract |
| Capabilities (single reader per side, zod, defaults, `web/src/config/`, `vite.config.ts`, CORS origin, `.env.example`) | §1 Scope, §3 Technical Decisions, §4 Component Overview |
| Experience (one file per side to add a setting) | §3 Module layout |
| Error Handling (none in the PRD for F04) | §5 Error handling (derived from the interview decision on invalid values) |
