# Spec: Idempotent Seed

**Complexity:** simple

## 1. Technical Overview

**What:** Rewrite `api/prisma/seed.ts` so that it can run any number of times on the same database. The three seed accounts are upserted by e-mail. On update their password hash, name and role are reset to the frozen seed values. The three sample tickets, with their replies, are created only when the seed customer does not yet own a ticket with that exact title. Each ticket is created in its own transaction. The seed never deletes or modifies rows it does not own. It prints one summary line saying whether sample tickets were created or already existed.

**Why:** The current seed uses plain `create` calls. A second run fails on the `User.email` unique constraint, and the sample tickets would be duplicated if it got further. One-command startup (F05) runs migrations and the seed on every invocation, including reruns without shutdown, so the seed must be safe to repeat. The black-box suite and the front login need the three accounts to always log in with their documented passwords, even if someone changed them in between.

**Scope:**

**Included:**
- Upsert of the 3 frozen accounts keyed by e-mail (`admin@balcao.dev`, `agente@balcao.dev`, `cliente@balcao.dev`), resetting `passwordHash`, `name` and `role` on every run. The row `id` is preserved.
- Conditional creation of the 3 sample tickets ("Não consigo emitir a segunda via do boleto", "Erro ao salvar o perfil", "Dúvida sobre troca de senha"), matched by exact title among the seed customer's tickets. Each one is created together with its replies inside one transaction.
- Summary line on stdout that distinguishes "created N" from "already existed". Exit code 0 on success, 1 on any failure, with the Prisma error on stderr.
- Compatibility with databases already populated by the pre-F03 seed: no duplicates are created.
- Output contract (provided to F05): a seed command, `npx tsx prisma/seed.ts` run from `api/`, that reads `DATABASE_URL` from the process environment and is safe to run repeatedly.

**Excluded (owned elsewhere):**
- Calling the seed during startup and the `ERRO: seed falhou, veja .run/logs/seed.log` message (F05).
- Changing how `api/.env` is loaded by npm scripts or the config module (F04). `npm run seed` stays as it is and keeps working for developers who created `api/.env`.
- Any change to account e-mails, passwords, names or roles (PRD Out of Scope, frozen contract).
- Concurrent seed runs against the same database. One database per copy makes this unnecessary.

## 2. Architecture Impact

Affected components:
- `api/prisma/seed.ts` (modified): rewritten as idempotent.
- `api/test/integration/seed.test.ts` (new): integration suite that spawns the real seed command against `balcao_test`.
- No schema change and no migration. The upsert key is the existing unique `User.email`. Ticket matching uses `(customerId, title)` without a new index (3 lookups per run, small table).

```mermaid
graph TD
    F05["scripts/up.sh (F05)"] -->|"npx tsx prisma/seed.ts"| S["api/prisma/seed.ts"]
    DEV[Developer] -->|"npm run seed (with api/.env)"| S
    T["api/test/integration/seed.test.ts"] -->|"spawn, DATABASE_URL=balcao_test"| S
    S -->|"upsert by email"| U[("User")]
    S -->|"findFirst customerId+title, then create in transaction"| K[("Ticket + Reply")]
    BB["blackbox suite / API users"] -->|"register, create tickets"| U
    BB --> K
```

## 3. Technical Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-off |
|----------|----------------|----------------------|-----------|
| Canonical invocation | `npx tsx prisma/seed.ts` run from `api/`, with `DATABASE_URL` taken from the process environment. `npm run seed` (`tsx --env-file=.env`) is left untouched (interview) | Switch the npm script to `--env-file-if-exists=.env` | No `package.json` change and no overlap with F04/F05. `npm run seed` still requires `api/.env`, which only affects developers who skip the harness |
| Account idempotency | `prisma.user.upsert({ where: { email } })`. `create` and `update` both set `name`, `role` and a freshly computed bcrypt hash (cost 10) | Compare the hash and skip the update when it matches | Always writing is simpler and guarantees the reset. It costs about 3 bcrypt hashes per run, well under a second |
| Sample ticket idempotency | For each sample, an interactive `prisma.$transaction`. Inside it, `ticket.findFirst({ customerId: <seed customer>, title })`. If absent, `ticket.create` with nested `replies.create` | A unique constraint on `(customerId, title)` plus upsert | No migration, and tests or users can still open tickets with any title. Matching is scoped to the seed customer, so another user's ticket with the same title never blocks or satisfies the sample |
| Existing sample tickets | Never touched. No field reset, even if status, assignee or replies changed | Reset sample tickets to their seed state | The PRD forbids touching data created by tests, and a sample ticket may have been modified by them. Only accounts are reset |
| Summary wording | `seed ok: admin@balcao.dev, agente@balcao.dev, cliente@balcao.dev (<suffix>)`, where suffix = `3 chamados de exemplo criados` (N=3), `2 chamados de exemplo criados` (N=2), `1 chamado de exemplo criado` (N=1), or `chamados de exemplo já existiam` (N=0) | Always print the count | Matches the PRD wording for the first run and for reruns, and stays grammatical in the partial-recovery case |
| Failure reporting | Any error is printed to stderr with `console.error` (Prisma message included), the client is disconnected, and the process exits with code 1. No summary line is printed | Custom error messages | F05 only needs the exit code and the log. The raw Prisma message (e.g. `Can't reach database server`) is the most useful diagnostic |
| Test style | Integration suite in `api/test/integration/seed.test.ts` that spawns the real command three times against `balcao_test` (interview) | Export a `runSeed(prisma)` function and call it in-process | Exercises the real CLI (exit code, stdout, env-only config) and avoids an export that knip would flag. Slower, about 2–4 s per spawn |

## 4. Component Overview

**Backend (seed):**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `api/prisma/seed.ts` | Modified | Idempotent seed CLI | Declare the frozen accounts and sample tickets as data. Upsert accounts. Ensure each sample ticket in its own transaction and count creations. Print the summary. Map errors to exit 1 |
| `api/test/integration/seed.test.ts` | New | Integration suite | Clean `balcao_test`, spawn `npx tsx prisma/seed.ts` with the test `DATABASE_URL`, assert exit codes, stdout, row counts, hashes and preservation of foreign rows |

**Internal structure of `seed.ts` (described, not code):**

| Element | Responsibility |
|---|---|
| `SEED_ACCOUNTS` | Ordered list of `{ key: admin \| agent \| customer, email, password, name, role }`. The order defines the e-mail order in the summary |
| `SAMPLE_TICKETS` | Ordered list of the 3 samples. Each has `title`, `description`, optional `status`/`category`/`priority`/`triageStatus`, optional assignee given as an account key, and replies given as `{ author: account key, body }` |
| `upsertAccounts(prisma)` | Returns a map from account key to user id |
| `ensureSampleTicket(prisma, sample, ids)` | Transactional check-then-create. Returns `true` when it created the ticket |
| `formatSummary(created)` | Builds the summary line described in §3 |
| `main()` | Runs the steps in order (accounts, then tickets in list order), prints the summary, sets the exit code and always disconnects |

## 5. CLI Contract

**Command:** `npx tsx prisma/seed.ts`, run from `api/`. Required environment: `DATABASE_URL`. `api/.env` is not read by this form.

**Stdout on success (exit 0)**: exactly one line.

First run on an empty, migrated database:
```
seed ok: admin@balcao.dev, agente@balcao.dev, cliente@balcao.dev (3 chamados de exemplo criados)
```

Any later run where all 3 samples exist:
```
seed ok: admin@balcao.dev, agente@balcao.dev, cliente@balcao.dev (chamados de exemplo já existiam)
```

Recovery run where one sample was missing:
```
seed ok: admin@balcao.dev, agente@balcao.dev, cliente@balcao.dev (1 chamado de exemplo criado)
```

**Error handling:**

| Exit | Condition | Output |
|------|-----------|--------|
| 1 | Database unreachable or credentials invalid | stderr: Prisma connection error (e.g. `Can't reach database server at ...`). No `seed ok` line |
| 1 | Migrations not applied (missing tables) | stderr: Prisma error naming the missing table. No `seed ok` line |
| 1 | Failure while creating a sample ticket | stderr: Prisma error. Tickets committed before the failure stay. The failing ticket and its replies are rolled back, so a rerun creates only the missing ones |

The F05 wrapper message `ERRO: seed falhou, veja .run/logs/seed.log` is produced by F05, not by the seed.

## 6. Data Model

No schema change. The seed writes these rows.

**Accounts (`User`, upserted by `email`; frozen values):**

| email | password | name | role |
|---|---|---|---|
| `admin@balcao.dev` | `Admin@123` | `Admin` | `admin` |
| `agente@balcao.dev` | `Agente@123` | `Ana Atendente` | `agent` |
| `cliente@balcao.dev` | `Cliente@123` | `Carlos Cliente` | `customer` |

**Sample tickets (`Ticket`, owner = seed customer, matched by exact `title`):**

| title | status | category | priority | triageStatus | assignee | replies (author: body) |
|---|---|---|---|---|---|---|
| Não consigo emitir a segunda via do boleto | `open` (default) | null | null | `pending` (default) | none | none |
| Erro ao salvar o perfil | `in_progress` | `technical` | `medium` | `done` | agente | agente: "Oi, Carlos! Já estamos olhando o problema." |
| Dúvida sobre troca de senha | `resolved` | `account` | `low` | `done` | agente | agente: "A senha precisa ter pelo menos 8 caracteres."; cliente: "Obrigado!" |

Descriptions are kept verbatim from the current seed. The first sample stays `pending`, so a running worker will triage it, as it does today.

**Write rules:**
- Accounts: `update` sets `passwordHash`, `name` and `role`. `id` and `createdAt` are preserved, so tickets and replies keep their foreign keys.
- Tickets: created only when absent. Never updated or deleted.
- No `delete`/`deleteMany` anywhere in the seed.

## 7. Testing Strategy

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `api/test/integration/seed.test.ts` | Integration (spawns the seed process against `balcao_test`) | `api/prisma/seed.ts` | Every branch: account create/update, ticket create/skip, partial recovery, error exit |

Run with `cd api && npx vitest run --config vitest.integration.config.mts test/integration/seed.test.ts`. The integration config maps `DATABASE_URL_TEST` to `DATABASE_URL`, and the spawned child inherits it. Each test calls `cleanDatabase()` from `test/integration/helpers.ts` in `beforeEach`, against the test database only. The spawn helper runs `npx tsx prisma/seed.ts` with `cwd` = `api/` and returns `{ code, stdout, stderr }`. Per-test timeout is 60 s. The tests use `prisma` from the helpers to prepare and inspect rows directly.

**Test functions** (names in Portuguese, following the existing integration tests):

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `primeira execução cria as contas e os chamados de exemplo` | Empty DB, one run | Exit 0. Summary ends with `(3 chamados de exemplo criados)`. 3 users with the frozen name and role. `bcrypt.compare` true for each password. 3 tickets with the expected fields, reply counts 0/1/2 and reply authors |
| `três execuções seguidas saem com 0 e não duplicam` | Three runs | Every exit is 0. Runs 2 and 3 print `(chamados de exemplo já existiam)`. Exactly 1 user per seed e-mail. Exactly 1 seed-customer ticket per sample title. Reply count unchanged after run 1 |
| `restaura senha, nome e papel alterados` | After run 1, set admin to name `Outro`, role `customer` and a hash of `Trocada@123`; run again | Admin name `Admin`, role `admin`, hash matches `Admin@123`, same `id` |
| `recria só o chamado de exemplo que falta` | After run 1, delete the "Erro ao salvar o perfil" reply and ticket; run again | Summary `(1 chamado de exemplo criado)`. 1 ticket per title. Recreated ticket has 1 reply by agente. The other two samples keep their ids |
| `chamado de outro cliente com o mesmo título não conta` | Empty DB plus another customer owning a ticket titled "Erro ao salvar o perfil"; run | Summary `(3 chamados...)`. Seed customer owns 1 such ticket. The other customer's ticket is unchanged |
| `preserva usuários e chamados criados fora da seed` | After run 1, create a non-seed customer with a ticket and an extra seed-customer ticket; run again | Both tickets and the user exist with unchanged fields. User count 4 |
| `banco com dados da seed antiga não duplica` | Insert the exact rows the pre-F03 seed produced (3 users, 3 tickets, 3 replies); run | Exit 0. Summary `(chamados de exemplo já existiam)`. Counts unchanged |
| `banco inacessível sai com código 1` | Spawn with `DATABASE_URL` pointing to a closed local port | Exit 1. stderr mentions that the database server is unreachable. stdout has no `seed ok` |

## Assumptions and PRD Traceability

**Decisions taken in the interview:**
- The project is greenfield for Foundations (F01, F02, F04 and F07 are not implemented). F03 proceeds anyway: it has no dependencies and touches only the seed and one test file.
- Canonical command `npx tsx prisma/seed.ts` with `DATABASE_URL` from the environment. `npm run seed` stays unchanged.
- Implementation tests: integration suite that spawns the real command (`api/test/integration/seed.test.ts`).
- Quality gates: API unit tests (`npm test`) and the seed integration test.

**Defaulted decisions:**
- "Exactly 3 sample tickets for the seed customer" is read as exactly one seed-customer ticket per sample title. The seed customer may own any number of other tickets created by tests.
- Existing sample tickets are never reset. Only accounts are.
- Grammatical summary for partial recovery (`1 chamado de exemplo criado`, `2 chamados de exemplo criados`).
- The stale `CLAUDE.md` mentions of `api/tests/` and `npm run migrate` are ignored. The real conventions (`api/test/integration/`, `prisma migrate deploy`) are followed.
- `npx tsc --noEmit` is not a gate for F03, because legacy type errors are F09's scope.

**PRD block → spec section:**

| PRD block | Spec destination |
|---|---|
| Provides (seed command safe to run repeatedly → F05) | §1 Scope (output contract), §5 CLI Contract |
| Capabilities (upsert by e-mail, reset hash/name/role, conditional tickets, never delete, frozen accounts) | §3 Technical Decisions, §6 Data Model |
| Experience (first-run and rerun messages) | §5 CLI Contract (stdout) |
| Error Handling (DB unreachable → exit 1; per-ticket transaction) | §5 Error handling, §3 Failure reporting |
