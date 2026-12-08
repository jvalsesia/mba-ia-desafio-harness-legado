# Implementation Plan: Copy Identity and Address Allocation

**Prerequisites:**
- Node.js 22+ (built-in `crypto`, `net`, `fs`, `child_process`, `node:test`)
- Git 2.5+ (worktrees)
- Bash (3.2+ compatible syntax) and `ps` available on Linux and macOS
- No new npm dependencies; no environment variables required

### Stage 1: Identity core

**1. Runtime-state ignore rule** - Add the `.run/` folder to the repository `.gitignore` so per-copy state never shows up in `git status` of any worktree.

**2. Root and slug derivation** - Create the Node identity module that finds the canonical root of the worktree it lives in and derives the slug, port offset, database name and uploads folder from it, following the rules in spec §3 and §6.

**3. Port allocation** - Add the free-port check, the reserved-port skip list, the bounded upward probing and the ownership check that keeps a busy stored port when this copy's own recorded process holds it.

**4. Persistent env file and CLI output** - Implement reading, merging (preserving keys owned by other features) and atomic writing of `.run/env`, creation of the uploads folder, the `KEY=VALUE` stdout contract and the exit codes and messages from spec §5.

### Stage 2: Shell integration

**5. Bash wrapper** - Create the sourceable wrapper that runs the Node module located next to it, fails clearly when Node is missing, and exports the `BALCAO_*` variables for the future up and down scripts.

**6. Determinism and isolation suite** - Add the co-located `node:test` suite described in spec §7, exercising temporary repositories and worktrees, occupied ports, PID-based ownership, env-file preservation and error paths.
