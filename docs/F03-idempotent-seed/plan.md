# Implementation Plan: Idempotent Seed

**Prerequisites:**
- Node.js 22+ with `api/` dependencies installed (`@prisma/client`, `bcryptjs`, `tsx`, `vitest` already declared; no new dependencies)
- A Postgres 16 database with all migrations in `api/prisma/migrations/` applied
- `DATABASE_URL` in the process environment of the seed command (no `api/.env` required); `DATABASE_URL_TEST` pointing to `balcao_test` for the integration suite
- No schema change and no new migration

### Stage 1: Seed data and accounts

**1. Frozen seed data** - Restructure the seed so the three accounts and the three sample tickets (with their replies, assignee and fields) are declared as data, keeping every e-mail, password, name, role, title, description and reply text identical to today's seed (spec §6).

**2. Account upsert** - Replace account creation with an upsert keyed by e-mail that, on every run, resets the password hash, name and role to the frozen values while keeping the existing row identity (spec §3).

### Stage 2: Sample tickets and reporting

**3. Conditional sample tickets** - Ensure each sample ticket exists for the seed customer by exact title, creating a missing one together with its replies inside its own transaction and never updating or deleting existing tickets of any user (spec §3, §6).

**4. Summary and exit codes** - Print the single summary line that reports how many sample tickets were created or that they already existed, and make every failure print the database error to stderr and exit with code 1 after disconnecting (spec §5).
