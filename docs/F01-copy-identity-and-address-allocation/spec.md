# Spec: Copy Identity and Address Allocation

**Complexity:** simple

## 1. Technical Overview

**What:** A small Node module (`scripts/lib/identity.mjs`) plus a thin Bash wrapper (`scripts/lib/identity.sh`) that, for the git worktree they live in, resolve a stable per-copy identity: a slug, an API port, a front port, a database name and an uploads folder. The result is persisted to `<worktree>/.run/env` and printed as `KEY=VALUE` lines. Rerunning returns the same values unless a stored port has since been taken by something that does not belong to this copy.

**Why:** Balcão assumes it is the only copy in the world (fixed 4000/5173/5432, one `balcao` database, `/tmp/balcao/uploads`). Every later harness piece — shared Postgres (F02), startup (F05), shutdown (F06), agent docs (F12) — needs one deterministic answer to "which addresses belong to this worktree?". Putting the computation in Node (already a prerequisite of the grader's machine) removes the Linux/macOS differences that a pure-shell version would hit (`sha1sum` vs `shasum`, Bash 3.2, `/tmp` → `/private/tmp` symlink) and makes it testable with the built-in `node:test` runner.

**Scope:**

**Included:**
- Worktree root resolution from the script's own location (works from any subfolder and in `git worktree add` copies).
- Slug derivation from the canonical worktree path; deterministic port offset from the same hash.
- Free-port probing for the API and front ports, skipping reserved ports.
- Persistence and reuse of values in `.run/env`, including ownership check of busy stored ports through this copy's PID files.
- Preservation of keys written by other features into `.run/env` (e.g. `PG_PORT` from F02).
- Creation of `.run/` and `.run/uploads/`; `.gitignore` entry for `.run/`.
- Bash wrapper that exports the values with a `BALCAO_` prefix for `up.sh`/`down.sh`.
- Output contract (provided to F02, F05): `SLUG`, `WORKTREE`, `API_PORT`, `WEB_PORT`, `API_URL`, `WEB_URL`, `DB_NAME`, `UPLOAD_DIR`.

**Excluded (owned elsewhere):**
- Choosing the Postgres host port and creating the database (F02) — F01 only reserves the `DB_NAME` and keeps `PG_PORT` untouched if present.
- Writing PID files and starting processes (F05); F01 only reads PID files.
- Cleaning up `.run/` of deleted worktrees (PRD Out of Scope).

## 2. Architecture Impact

Affected components:
- `scripts/lib/identity.mjs` (new) — core logic and CLI entry point.
- `scripts/lib/identity.sh` (new) — Bash wrapper sourced by `scripts/up.sh` / `scripts/down.sh` (F05/F06).
- `scripts/lib/identity.test.mjs` (new) — `node:test` suite.
- `.gitignore` (modified) — adds `.run/`.
- `<worktree>/.run/env`, `<worktree>/.run/uploads/` (runtime, gitignored).

```mermaid
graph TD
    A["scripts/up.sh (F05)"] -->|source| B["scripts/lib/identity.sh"]
    D["scripts/down.sh (F06)"] -->|source| B
    B -->|node| C["scripts/lib/identity.mjs"]
    U[Agent or developer] -->|"node scripts/lib/identity.mjs"| C
    C -->|"git rev-parse --show-toplevel"| G[Git]
    C -->|"read/write"| E[".run/env"]
    C -->|"read"| P[".run/*.pid"]
    C -->|"probe"| N["TCP ports on 127.0.0.1 and ::"]
    C -->|mkdir| F[".run/uploads"]
    E -->|"DB_NAME"| PG["F02 shared Postgres"]
```

## 3. Technical Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-off |
|----------|----------------|----------------------|-----------|
| Implementation language | Node ESM core (`identity.mjs`, only built-in modules: `crypto`, `net`, `fs`, `path`, `child_process`) + Bash wrapper | Pure Bash with `shasum`/`sha1sum` and `/dev/tcp` | Adds a Node hop per call (~50 ms) but behaves identically on Linux and macOS and is unit-testable without new dependencies |
| Root detection | `git rev-parse --show-toplevel` executed with `cwd` = the script's own directory, then `fs.realpathSync` | Use the caller's `cwd` | The script always belongs to the worktree it describes; calling from any folder gives the same answer. Tests must copy the script into the repos they create (no test-only override) |
| Slug format | `<base>_<hex6>`: `base` = basename lowercased, every run of chars outside `[a-z0-9]` → `_`, trimmed of `_`, truncated to 32 chars, `copia` if empty; `hex6` = first 6 hex chars of SHA-1 of the canonical absolute root | `<base>-<hex6>` (hyphen, as in PRD prose) | Underscore keeps `balcao_<slug>` a valid unquoted Postgres identifier (PRD example `copia_b_3f9a1c` already uses it); max slug length 39, DB name ≤ 46 < 63 |
| Port allocation | Offset `N = parseInt(hex6, 16) % 200`; candidates API `4100+N`, front `5200+N`; probe upward up to 50 ports, skipping reserved set {3000, 4000, 5173, 5432} | Always scan from a fixed base | Stable addresses per worktree, low collision probability (1/200) and collisions resolved by probing |
| Free-port check | Try `net.createServer().listen(port, '127.0.0.1')` and, if IPv6 is available, `listen(port, '::')`; port is free only if every bind succeeds, then the server is closed | `lsof`/`ss` parsing | No external tools; detects listeners on either stack (Vite may bind `::1`). Small race window between check and real bind is accepted (documented) |
| Ownership of busy stored ports | A stored port that is busy is kept only if the matching PID file (`.run/api.pid` for `API_PORT`, `.run/web.pid` for `WEB_PORT`) names a live process whose command line (`ps -o command= -p <pid>`) contains the canonical worktree root | Identify the listener of the port with `lsof` | Works with plain `ps` on Linux and macOS; requires F05 to launch processes with absolute paths inside the worktree (recorded in Assumptions) |
| `.run/env` format | Plain `KEY=VALUE` lines, no quoting, `#` comments ignored, unknown keys preserved in original order, known keys rewritten in a fixed order; written atomically (`.run/env.tmp` + rename) | Shell-sourceable quoted file | Values may contain spaces (paths); consumers parse line-by-line splitting on the first `=` instead of `source`-ing |
| Wrapper export names | `identity.sh` defines `balcao_identity`, which exports `BALCAO_SLUG`, `BALCAO_WORKTREE`, `BALCAO_API_PORT`, `BALCAO_WEB_PORT`, `BALCAO_API_URL`, `BALCAO_WEB_URL`, `BALCAO_DB_NAME`, `BALCAO_UPLOAD_DIR` | Export unprefixed names | Avoids clobbering generic variables (`PORT`, `API_URL`) in the caller's shell; F05 maps them to the app's variables explicitly |

## 4. Component Overview

**Harness scripts:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `scripts/lib/identity.mjs` | New | Identity core and CLI | Resolve canonical root; derive slug, offset, DB name, uploads dir; read/merge/write `.run/env`; probe ports and check ownership; print `KEY=VALUE`; exit codes |
| `scripts/lib/identity.sh` | New | Bash adapter | Define `balcao_identity` (runs the `.mjs` next to it, fails if `node` is missing, parses stdout, exports `BALCAO_*`); safe to `source` under `set -euo pipefail` and Bash 3.2 |
| `scripts/lib/identity.test.mjs` | New | `node:test` suite | Build temporary git repos/worktrees with a copy of the script; assert determinism, uniqueness, probing, ownership, persistence and errors |
| `.gitignore` | Modified | Ignore runtime state | Add `.run/` |

**Exported functions of `identity.mjs` (for tests and the CLI `main`):**

| Function | Responsibility |
|---|---|
| `resolveRoot(scriptDir)` | Canonical absolute worktree root via git + `realpathSync` |
| `deriveSlug(root)` | `{ slug, hex6, offset }` |
| `isPortFree(port)` | Promise<boolean> per the bind rule above |
| `isOwnedPid(pidFile, root)` | Live process whose command line contains `root` |
| `allocatePort({ stored, candidate, pidFile, root })` | (a) stored valid (integer, non-reserved) and free → keep; (b) stored valid, busy and owned → keep; (c) stored valid, busy and not owned → probe upward from `stored + 1`; (d) no stored value or stored reserved/invalid → probe upward from `candidate`. Probing skips reserved ports and gives up after 50 attempts |
| `readEnvFile(path)` / `writeEnvFile(path, entries)` | Parse preserving unknown keys; atomic write |
| `main()` | Orchestrates, prints, sets exit code |

## 5. CLI Contract

**Command:** `node scripts/lib/identity.mjs` (no arguments; may be run from any directory).

**Stdout on success (exit 0)** — exactly these lines, in this order:

```
SLUG=copia_b_3f9a1c
WORKTREE=/home/user/copia-b
API_PORT=4137
WEB_PORT=5237
API_URL=http://localhost:4137
WEB_URL=http://localhost:5237
DB_NAME=balcao_copia_b_3f9a1c
UPLOAD_DIR=/home/user/copia-b/.run/uploads
```

**`.run/env` after success:**

```
SLUG=copia_b_3f9a1c
WORKTREE=/home/user/copia-b
API_PORT=4137
WEB_PORT=5237
API_URL=http://localhost:4137
WEB_URL=http://localhost:5237
DB_NAME=balcao_copia_b_3f9a1c
UPLOAD_DIR=/home/user/copia-b/.run/uploads
PG_PORT=55432
```

(`PG_PORT` present only if a previous writer — F02 — put it there; F01 never adds, changes or removes it.)

**Stderr:** informational lines prefixed `[identity]` only when a port is reassigned, e.g. `[identity] porta 4137 ocupada por outro processo, usando 4138`.

**Error codes:**

| Exit | Condition | Stderr message |
|------|-----------|----------------|
| 1 | Script not inside a git work tree | `ERRO: identity precisa rodar dentro de um clone ou worktree do Balcão.` |
| 1 | No free port after 50 attempts | `ERRO: nenhuma porta livre para <api\|front> entre <first> e <last>.` |
| 1 | `.run/` not writable | `ERRO: não foi possível gravar <root>/.run/env: <reason>` |
| 127 | (wrapper only) `node` not on PATH | `ERRO: node não encontrado. Pré-requisitos: Docker, Git, Node.js 22+.` |

## 6. Data Model

**File: `<worktree>/.run/env`** (gitignored, UTF-8, LF line endings)

| Key | Example | Owner | Rule |
|-----|---------|-------|------|
| `SLUG` | `copia_b_3f9a1c` | F01 | `^[a-z0-9_]{1,39}$`; recomputed every run (deterministic) |
| `WORKTREE` | `/home/user/copia-b` | F01 | Canonical absolute root (symlinks resolved) |
| `API_PORT` | `4137` | F01 | Reused when free or owned; never in {3000, 4000, 5173, 5432} |
| `WEB_PORT` | `5237` | F01 | Same rule as `API_PORT` |
| `API_URL` | `http://localhost:4137` | F01 | Derived from `API_PORT` |
| `WEB_URL` | `http://localhost:5237` | F01 | Derived from `WEB_PORT` |
| `DB_NAME` | `balcao_copia_b_3f9a1c` | F01 | `balcao_` + `SLUG` |
| `UPLOAD_DIR` | `/home/user/copia-b/.run/uploads` | F01 | `<WORKTREE>/.run/uploads`; directory created if missing |
| `PG_PORT` | `55432` | F02 | Preserved verbatim |
| any other key | — | others | Preserved verbatim, in original relative order, after F01 keys |

**PID files read (written by F05):** `<worktree>/.run/api.pid`, `<worktree>/.run/web.pid` — single integer line.

## 7. Testing Strategy

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `scripts/lib/identity.test.mjs` | Unit + process-level (spawns `node identity.mjs` in temporary repos) | `identity.mjs`, `.gitignore` entry | All branches of allocation and env merge |

Run with `node --test scripts/`. Each test creates a temp dir under `os.tmpdir()`, `git init`s a repo, copies `scripts/lib/identity.mjs` and the repository `.gitignore` into it, commits, and (where needed) adds extra worktrees with `git worktree add`. Temp dirs are removed in `after` hooks; any `net.Server` used to occupy ports is closed.

**Test functions:**

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `deriveSlug is deterministic and sanitized` | Same path twice; path with spaces/uppercase/accents | Equal results; matches `^[a-z0-9_]{1,39}$`; base truncated to 32 |
| `deriveSlug uses canonical path` | Path reached via a symlink | Same slug as the real path |
| `first run prints and writes all keys` | Fresh repo | Exit 0; 8 stdout lines in order; `.run/env` has same values; `.run/uploads` exists |
| `rerun is stable` | Run twice | Identical stdout; identical `.run/env` |
| `run from subfolder resolves same root` | Invoke with `cwd` in a nested folder | Same output as from root |
| `two worktrees get distinct identities` | Main + `git worktree add` | Different SLUG, DB_NAME, UPLOAD_DIR; different API_PORT and WEB_PORT while both persisted |
| `busy candidate port is skipped` | Occupy candidate API port with a `net.Server` | API_PORT ≠ candidate; port free at time of check; stderr has `[identity]` line |
| `busy stored port not owned is reassigned` | Persist identity, occupy stored API port with unrelated server | New API_PORT; `.run/env` updated |
| `busy stored port owned is kept` | Write `.run/api.pid` for a child process whose argv contains the root, occupy the port from it | API_PORT unchanged |
| `stale pid file does not grant ownership` | `.run/api.pid` with dead PID; port occupied by unrelated server | Port reassigned |
| `reserved ports are never chosen` | Unit-test `allocatePort` with candidate 5430 and 5430–5431 busy | Result skips 5432 |
| `unknown keys are preserved` | Pre-seed `.run/env` with `PG_PORT=55432` and `FOO=bar` | Both kept verbatim after rerun |
| `no free port fails` | Occupy 50 consecutive ports from candidate | Exit 1; stderr names the range |
| `outside git fails` | Copy script into a non-git temp dir | Exit 1; error message |
| `.run is gitignored` | After a run | `git status --porcelain` empty |
| `wrapper exports BALCAO_ vars` | `bash -c 'source scripts/lib/identity.sh && balcao_identity && env'` | All 8 `BALCAO_*` present and equal to `.run/env` values |

## Assumptions and PRD Traceability

**Assumptions / decisions taken in the interview or defaulted:**
- Node core + Bash wrapper; standalone CLI `node scripts/lib/identity.mjs`; tests with `node:test` co-located in `scripts/lib/` (interview).
- Slug separator `_` instead of `-` mentioned in PRD prose, for unquoted Postgres identifiers (consistent with the PRD example).
- Reserved port set {3000, 4000, 5173, 5432} is skipped explicitly during probing (the probing window of the front range, 5200–5449, would otherwise include 5432).
- Ownership requires F05 to launch API and front with command lines containing the absolute worktree path (e.g. absolute path to `node_modules/.bin/tsx` / `vite`, or `--root <worktree>`), and to write `.run/api.pid` / `.run/web.pid`.
- Concurrent `identity` runs in two worktrees at the same instant may race for the same probed port; accepted (startups are human/agent-triggered, not simultaneous by design).
- `.run/` is never deleted by F01; data of removed worktrees is out of scope.
- `API_URL`/`WEB_URL` use `localhost` (CORS origin and browser URL must match exactly; F04/F05 use the same host).

**PRD block → spec section:**

| PRD block | Spec destination |
|---|---|
| Provides (slug, ports, DB name, uploads folder → F02, F05) | §1 Scope (output contract), §5 CLI Contract, §6 Data Model |
| Capabilities | §3 Technical Decisions, §6 Data Model |
| Experience (invisible except through F05; agents read `.run/env`) | §5 CLI Contract (standalone command) |
