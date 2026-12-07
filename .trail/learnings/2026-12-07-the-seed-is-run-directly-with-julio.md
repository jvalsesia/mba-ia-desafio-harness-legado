---
title: The seed is run directly with tsx and reads the database address from the environment
author: Julio
date: 2026-12-07
branch: main
cost: { minutes: 22, tokens: 222470 }
id: l-8e77b8f4
scope: repo
status: active
src: agent
touches:
  - docs/F03-idempotent-seed/spec.md
  - docs/F03-idempotent-seed/plan.md
  - docs/F03-idempotent-seed/contract.md
  - api/prisma/seed.ts
---

## Decided
- The canonical seed command is `npx tsx prisma/seed.ts` run from `api/`, with `DATABASE_URL` in the process environment. The `npm run seed` script is left as is (it loads `api/.env` and fails without it); startup (F05) passes variables in the environment and calls the seed directly.
- Accounts are upserted by e-mail and always reset to the frozen password, name and role; sample tickets are created only when the seed customer has no ticket with that exact title, each in its own transaction, and existing tickets are never reset or deleted.
- The seed is tested by spawning the real command three times against `balcao_test` (integration suite), not by calling an exported function, so exit code and stdout are covered and knip sees no extra export.

In the code:
- `api/prisma/seed.ts`; tests in `api/test/integration/seed.test.ts`
- run: `cd api && npx vitest run --config vitest.integration.config.mts test/integration/seed.test.ts`
- full design: `docs/F03-idempotent-seed/spec.md`

## Tried and ruled out
- Switching the npm script to `--env-file-if-exists`: needs Node 22.9+ and overlaps with configuration (F04) and startup (F05).
- A unique constraint on (customer, title) for the samples: needs a migration and would forbid tests from opening tickets with those titles.

## Watch out
- "Exactly 3 sample tickets for the seed customer" means one per sample title; tests may add other tickets to the seed customer.
- Databases filled by the old non-idempotent seed must not get duplicates on the first run of the new seed.
