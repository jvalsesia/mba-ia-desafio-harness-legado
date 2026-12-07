---
title: "Per-copy identity is computed in Node, not pure shell"
author: Julio
date: 2026-12-07
branch: main
cost: { minutes: 1, tokens: 2141 }
id: l-15b07534
scope: repo
status: active
src: agent
---

## Decided
- Each worktree's identity (slug, API/front ports, database name, uploads folder) is computed by a small Node module, with only a thin Bash wrapper around it. Node is already a prerequisite on the grader's machine (Linux/macOS + Docker + Git + Node), and this avoids platform differences that pure shell hits.
- The identity is also a standalone command, so an agent can find its copy's addresses without starting the whole stack.
- Harness scripts are tested with Node's built-in test runner, so no new dependency is needed.
- Entry points are shell scripts only (no root package.json, no Makefile).

In the code:
- `scripts/lib/identity.mjs` (core + CLI: `node scripts/lib/identity.mjs` prints KEY=VALUE and writes `.run/env`)
- `scripts/lib/identity.sh` (exports `BALCAO_*` vars for up.sh/down.sh)
- tests: `node --test scripts/` (co-located `scripts/lib/*.test.mjs`)
- slug `<basename>_<6 hex of sha1(realpath)>`; API 4100+N, front 5200+N, N = hex mod 200; probe up to 50 ports, skip 3000/4000/5173/5432
- full design: `docs/F01-copy-identity-and-address-allocation/spec.md`

## Tried and ruled out
- Pure Bash: breaks on macOS differences (`shasum` vs `sha1sum`, Bash 3.2, `/tmp` -> `/private/tmp` symlink changing the hash) and is hard to test.
- bats for tests: not installed on the grader's machine.
- Library only sourced by up.sh: the F01 contract could not be verified without the full startup.
- Hyphen in the slug: `balcao_<slug>` would need quoting as a Postgres identifier.

## Watch out
- Port ownership on rerun relies on `.run/api.pid` / `.run/web.pid` and on the process command line containing the absolute worktree path, so the up script (F05) must launch API and front with absolute paths inside the worktree, or reruns will reassign ports.
- Host port 5432 is already used by another project's Postgres on the dev machine; never assume it is free.
