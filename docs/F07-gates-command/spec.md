# Spec: Gates Command

**Complexity:** medium

## 1. Technical Overview

**What:** A single command, `./scripts/gates.sh`, that runs every mechanical check of the harness (type-check, lint, unit tests, dependency rules, dead code), never stops at the first failure, and ends with one line per violation in the form `<ID> <repo-relative file>` (for an unused dependency, `<ID> <manifest> <dependency>`). The command is a thin Bash entry point over a Node aggregator (`scripts/gates/report.mjs`). The aggregator runs each tool with machine-readable output, maps every finding to a rule ID (G1–G10), collapses duplicates, prints a per-step header and the consolidated list, and sets the exit code (0 clean, 1 violations, 2 a tool or its prerequisites failed). The feature also delivers the tool configurations that define the rules in `api/` and `web/`: ESLint flat configs, dependency-cruiser configs and knip configs, plus the six new devDependencies that run them.

**Why:** Today nothing stops an agent from copying the legacy patterns it reads: environment reads scattered across the code, routes that talk to Prisma, services that import Express types, an import cycle, dead code. The PRD's strategy is to encode the invariants as gates first and let agents fix the code guided by the gate output (F08 and F09 do that refactor, F10 adds project rules, F11 runs a subset before each commit). The gates must protect the rule, not the sample, so every rule is written to catch other spellings of the same error (type-only imports, bracket access to `process.env`, re-exports, new file names).

**Scope:**

**Included:**
- `scripts/gates.sh` and the Node aggregator, with the per-step headers, the `== violações ==` section, duplicate collapsing and the exit codes 0, 1 and 2.
- Preflight: refuse to run without `api/node_modules` and `web/node_modules`, printing `rode ./scripts/up.sh primeiro`.
- Rule mapping G1–G10 as described in §3 and §6. The rule IDs come from the rule names and messages in the tool configs, so rules added later (F10's R1–R4) are reported without changing the aggregator.
- `api/eslint.config.mjs` and `web/eslint.config.mjs` (G2, G5), `api/.dependency-cruiser.cjs` (G4, G6, G7, G9) and `web/.dependency-cruiser.cjs` (G8, G9), `api/knip.json` and `web/knip.json` (G10).
- Review of `api/tsconfig.json` and `web/tsconfig.json` so that G1 covers every `.ts` and `.tsx` file under `api/src` and `web/src`.
- Six devDependencies in each of `api/` and `web/`: `eslint`, `@eslint/js`, `typescript-eslint`, `globals`, `dependency-cruiser`, `knip`.
- Unit tests of the aggregator (parsers, formatting, exit-code decision).
- Output contracts (provided to F08, F09, F10, F11): the gate runner and its line format, and the tool configurations.

**Excluded (owned elsewhere):**
- Making the current code pass the gates (F08 refactor, F09 hygiene). Until then the command is expected to report the known legacy violations.
- Project rules R1–R4 and their kit examples (F10). F07 only keeps the configs and the aggregator open to them.
- The pre-commit hook and its choice of checks (F11).
- Installing dependencies on a clean clone (`./scripts/up.sh`, F05). F07 only checks that they are installed.
- Documenting the gates in `AGENTS.md`, `docs/regras.md` or the README (F10, F12, F13).
- Changes to `kit-gates/`. The kit stays as delivered and is never analyzed by any tool.

## 2. Architecture Impact

Affected components:
- `scripts/gates.sh` (new): Bash entry point and preflight.
- `scripts/gates/report.mjs` (new): runs the tools, prints headers and the final list, decides the exit code.
- `scripts/gates/parsers.mjs` (new): pure functions that turn each tool's output into violations.
- `scripts/gates/parsers.test.mjs` (new): `node:test` suite.
- `scripts/gates/fixtures/` (new): captured tool outputs used by the tests.
- `api/eslint.config.mjs`, `web/eslint.config.mjs` (new).
- `api/.dependency-cruiser.cjs`, `web/.dependency-cruiser.cjs` (new).
- `api/knip.json`, `web/knip.json` (new).
- `api/package.json`, `web/package.json`, `api/package-lock.json`, `web/package-lock.json` (modified): devDependencies.
- `api/tsconfig.json`, `web/tsconfig.json` (reviewed; modified only if a source file is not covered).
- No change in `api/src/` or `web/src/` and no schema change.

```mermaid
graph TD
    U[Agent or developer] -->|"./scripts/gates.sh"| SH["scripts/gates.sh"]
    SH -->|"preflight: node_modules in api and web"| R["scripts/gates/report.mjs"]
    R -->|"tsc --noEmit -p api / -p web (G1)"| TSC[tsc]
    R -->|"eslint -f json (G2, G5)"| ES[ESLint]
    R -->|"vitest run --reporter=json (G3)"| VT[Vitest]
    R -->|"depcruise -T json (G4 G6 G7 G9 / G8 G9)"| DC[dependency-cruiser]
    R -->|"knip --reporter json (G10)"| KN[knip]
    ES --- EC["eslint.config.mjs (api, web)"]
    DC --- DCC[".dependency-cruiser.cjs (api, web)"]
    KN --- KC["knip.json (api, web)"]
    R --> P["scripts/gates/parsers.mjs"]
    P -->|"violations: ID + file (+ dependency)"| R
    R -->|"== violações == + exit 0, 1 or 2"| U
    K["kit-gates/verificar.sh"] -.->|"runs the command"| SH
    H["pre-commit hook (F11)"] -.->|"runs tsc and eslint"| ES
```

## 3. Technical Decisions

| Decision | Chosen Approach | Alternative Considered | Trade-off |
|----------|----------------|----------------------|-----------|
| Runner split | `gates.sh` stays minimal (resolve the repo root from its own location, preflight, `exec node scripts/gates/report.mjs`). Aggregation lives in Node: `report.mjs` runs the tools and prints, `parsers.mjs` holds pure parsing functions | One big Bash script that greps tool output | Parsing JSON and de-duplicating in Bash is fragile. Pure parsers are unit-testable with `node --test`, the convention F01 established for `scripts/` |
| New dependencies (interview) | `eslint` 10.16, `@eslint/js` 10.0, `typescript-eslint` 8.75, `globals` 17.15, `dependency-cruiser` 18.9 and `knip` 6.53 as devDependencies of both `api/` and `web/` | Install only what each side needs, without `globals` in `web/` | Symmetric configs and the PRD's rule that each package owns its tools. `knip` needs Node ≥ 22.12, a little above the README's "22 or later" |
| No root `package.json` | Each tool runs from the package that installed it. No root manifest is created | A root manifest with npm workspaces | A root manifest would be a new fixed-folder entry with its own lockfile, and the PRD names `api/` and `web/` as the owners of the tools |
| Where each tool runs | `tsc` and `depcruise` run with the repo root as working directory (`-p api`, `-p web`, targets `api/src` and `web/src`) so their paths are already repo-relative and G8 can see edges into `api/`. `eslint`, `vitest` and `knip` run with the package folder as working directory because they resolve their configs and entry points from there. The parsers normalize every path to repo-relative with forward slashes | Run everything from the root | ESLint flat config and knip resolve patterns relative to the package, and `vitest` is the unit-test config of `api/`. Normalizing in one place keeps the output uniform |
| Rule ID encoding | The ID is the leading `G<n>` or `R<n>` token of the dependency-cruiser rule name (for example `G4-http-sem-banco`) or of the ESLint message (for example `G5: process.env só em api/src/config`). `tsc` maps to G1, Vitest to G3, knip to G10. Any other ESLint finding (no-unused-vars, no-explicit-any, preset rules, parse errors) maps to G2 | A fixed table from tool rule names to IDs inside the aggregator | A new rule that follows the naming convention is reported by the existing aggregator. F10 adds R1–R4 by editing configs only |
| ESLint scope (interview) | `eslint` with the `recommended` presets of `@eslint/js` and `typescript-eslint`, no type-aware linting. `no-unused-vars` is set to `vars: all`, `args: all`, `caughtErrors: all`, with no ignore pattern. `no-explicit-any` is an error. `--max-warnings 0`, and warnings count as violations. Target: `src/` of each package | Only the two rules the PRD names | The grader plants other spellings of the same errors. The preset also reports a few extra common errors (empty object types, `require` imports, unused expressions) that F09 may have to clean |
| G5 selectors | One `no-restricted-syntax` entry per package with selectors for: `process.env`, `process['env']`, `globalThis.process.env` and `global.process.env` (dot and bracket forms), destructuring `env` out of `process` or `import.meta`, `import { env } from 'process'` (also `node:process`), `import.meta.env` and `import.meta['env']`. Every selector message starts with `G5:`. The entry applies to `src/**` except `src/config/**`, the only file exclusion in any config. The selectors live in one array so F10 can append R1 to the same rule | A second `no-restricted-syntax` entry for R1 | In a flat config two entries for the same rule and files replace each other. One array avoids a silent override |
| Type-only edges | dependency-cruiser runs with `tsPreCompilationDeps: true` and the package `tsconfig.json`, so `import type`, `export type … from`, `export * from`, side-effect imports and dynamic imports are all edges. G9 includes type-only cycles | Default (post-compilation) dependencies | The default drops type-only imports, which is exactly what G6 and G8 must catch |
| dependency-cruiser rules | `api`: G4 (`src/http/**` must not reach `@prisma/client` or `src/repositories/**`), G6 (`src/services/**` must not reach `express`, `multer`, `@types/express`, `@types/multer` or `src/http/**`), G7 (`openai` only from `src/integrations/**`), G9 (`no-circular`). `web`: G8 (nothing under `web/src` resolves into `api/`) and G9. No `exclude` or `doNotFollow` other than `node_modules` | Pattern checks with `git grep` | Resolved-dependency rules catch re-exports and aliases that a text search misses |
| G9 reporting | For a cycle, one line per module that takes part in it (duplicates collapsed) | Only the module where the cycle was detected | Either member identifies the cycle for the agent and for the kit. Listing all members tells the agent every file involved |
| knip setup | One `knip.json` per package. Entry points: `api` → `src/main.ts`, `src/jobs/triage-worker.ts`, `prisma/seed.ts`, `src/**/*.test.ts`, `test/**/*.test.ts` and the two Vitest configs; `web` → `src/main.tsx`, `index.html` and `vite.config.ts`. Unused files, exports, types, enum members, dependencies and devDependencies are all reported. Only `ignoreDependencies` for tools that run from npm scripts and that knip cannot see is allowed, each one justified in the spec's assumptions. No `ignore`, `ignoreExportsUsedInFile` or `project` exclusion of any path in `src/` | One run from the root with the `workspaces` option | No root manifest exists. Per-package runs give the same report and `package.json`-relative dependency lines |
| Test files as entries | Test files are knip entry points, as the PRD says. An export used only by a test file counts as used | Exclude tests from the entries | Matches the PRD. The consequence (an export referenced only from a test is not dead) is accepted |
| Steps and headers | Nine steps, run one after the other in a fixed order, each printing a header `[<IDs>] <label> ... ok` or `... <N> violação(ões)` followed by the tool's own output, cut to 20 lines. Sequential runs keep the output readable and the tool crash isolation simple | Run independent tools in parallel | Parallel runs would cut wall-clock time (target ≤ 90 s) but interleave output. Revisit only if the target is missed |
| Exit codes | 0: no violation and no crash. 1: at least one violation and no crash. 2: a tool could not run, or the preflight failed. A crash adds the line `GATES <tool> falhou ao executar` (tool names: `tsc`, `eslint`, `vitest`, `depcruise`, `knip`) to the list and the remaining steps still run. Exit 2 wins over 1 | Exit 1 for everything | The PRD separates "code is wrong" from "the gate could not judge" |
| Crash detection | A tool crashes when its binary is missing, it exits non-zero without producing parseable output, or its output is not in the expected shape. A tool that exits non-zero with parseable findings is not a crash | Treat every non-zero exit as a crash | `tsc`, `eslint` and the others exit non-zero when they find violations |
| Test fixtures | Captured tool outputs under `scripts/gates/fixtures/` (JSON and text), following the `scripts/` test convention from F01 | Inline strings in the tests | Real tool output is long. The fixtures document the shapes the parsers rely on |

## 4. Component Overview

**Tooling (shell and Node):**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `scripts/gates.sh` | New | Command entry point (`#!/usr/bin/env bash`, `set -euo pipefail`) | Resolve the repo root from the script's own location, check `api/node_modules` and `web/node_modules`, print `rode ./scripts/up.sh primeiro` and exit 2 when one is missing, then run `node scripts/gates/report.mjs` and return its exit code |
| `scripts/gates/report.mjs` | New | Aggregator | Run the nine steps in order without stopping, print headers and tool output, collect violations and crashes, collapse duplicates, print `== violações ==` and the lines, choose the exit code |
| `scripts/gates/parsers.mjs` | New | Pure parsing | One function per tool (`tsc` text, ESLint JSON, Vitest JSON, dependency-cruiser JSON, knip JSON), path normalization, rule-ID extraction |
| `scripts/gates/parsers.test.mjs` | New | Unit tests | See §7 |
| `scripts/gates/fixtures/` | New | Test inputs | Captured outputs of each tool, with and without findings |

**API tool configs:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `api/eslint.config.mjs` | New | G2 and G5 for `api/src` | Presets, the strict `no-unused-vars`, `no-explicit-any`, the G5 selector array excluding `src/config/**`, Node globals |
| `api/.dependency-cruiser.cjs` | New | G4, G6, G7, G9 | Rules and `tsPreCompilationDeps` as in §3 |
| `api/knip.json` | New | G10 for `api/` | Entries and reporting as in §3 |
| `api/package.json`, `api/package-lock.json` | Modified | devDependencies | Six new packages |
| `api/tsconfig.json` | Reviewed | G1 | Must keep covering `src`, `prisma` and `test` |

**Front tool configs:**

| File Path | New/Modified | Purpose | Key Responsibilities |
|-----------|--------------|---------|---------------------|
| `web/eslint.config.mjs` | New | G2 and G5 for `web/src` | Same rules as the API, browser globals, `.ts` and `.tsx`, the G5 selector array excluding `src/config/**` |
| `web/.dependency-cruiser.cjs` | New | G8, G9 | Rules as in §3 |
| `web/knip.json` | New | G10 for `web/` | Entries and reporting as in §3 |
| `web/package.json`, `web/package-lock.json` | Modified | devDependencies | Six new packages |
| `web/tsconfig.json` | Reviewed | G1 | Must keep covering every `.ts` and `.tsx` under `src` |

## 5. Runner Contract (CLI)

**Command:** `./scripts/gates.sh`, run from the repository root. No arguments. Requires `api/node_modules` and `web/node_modules`.

**Steps, in order:**

| # | Header | Tool and scope | Rules reported |
|---|--------|----------------|----------------|
| 1 | `[G1] tipos api` | `tsc --noEmit -p api` | G1 |
| 2 | `[G1] tipos web` | `tsc --noEmit -p web` | G1 |
| 3 | `[G2 G5] lint api` | ESLint on `api/src`, `--max-warnings 0` | G2, G5 |
| 4 | `[G2 G5] lint web` | ESLint on `web/src`, `--max-warnings 0` | G2, G5 |
| 5 | `[G3] testes api` | `vitest run` in `api/` (pattern `src/**/*.test.ts`) | G3 |
| 6 | `[G4 G6 G7 G9] arquitetura api` | dependency-cruiser on `api/src` | G4, G6, G7, G9 |
| 7 | `[G8 G9] arquitetura web` | dependency-cruiser on `web/src` | G8, G9 |
| 8 | `[G10] código morto api` | knip in `api/` | G10 |
| 9 | `[G10] código morto web` | knip in `web/` | G10 |

**Output shape (violations present):**
```
[G1] tipos api ... ok
[G1] tipos web ... ok
[G2 G5] lint api ... 2 violações
<ESLint's own output, up to 20 lines>
...
[G10] código morto web ... ok

== violações ==
G2 api/src/http/routes/stats.ts
G4 api/src/http/routes/stats.ts
G10 api/src/utils/legacy-sla.ts
G10 api/package.json lodash
```

A clean tree prints every header ending in `... ok`, then the heading `== violações ==` with no line under it, and exits 0.

**Line format:** `<ID> <repo-relative path>`, forward slashes, no absolute path, no line or column. For an unused dependency: `<ID> <path of the manifest> <dependency name>`. Duplicate lines appear once. Lines are ordered by step order and then by path.

**Error handling:**

| Exit | Condition | Output |
|------|-----------|--------|
| 2 | `api/node_modules` or `web/node_modules` is missing | `rode ./scripts/up.sh primeiro` on stderr. No header and no violation section |
| 2 | A tool binary is missing, or a tool fails without parseable output | The step header ends with `... falhou`. The line `GATES <tool> falhou ao executar` appears in the list. The remaining steps still run |
| 1 | At least one violation and no crash | The list described above |
| 0 | No violation and no crash | Empty list |

## 6. Data Model

No persistent data. The aggregator works with in-memory records.

**Violation:**

| Field | Type | Rule |
|-------|------|------|
| `ruleId` | string | `G1`–`G10`, or any `G<n>`/`R<n>` taken from a config rule name or message |
| `file` | string | Repo-relative path with forward slashes |
| `dependency` | string, optional | Present only for unused dependencies and devDependencies (G10) |

**Mapping from each tool's output:**

| Tool output | Fields read | Violation produced |
|-------------|-------------|--------------------|
| `tsc` text | Lines `<path>(<line>,<col>): error TS…` | `G1` for each distinct path. An error without a file path counts as a crash |
| ESLint JSON (`-f json`) | `filePath` and every entry of `messages` (warnings included) | The ID in the message's leading `G<n>`/`R<n>` token, otherwise `G2`, for each distinct file |
| Vitest JSON | `testResults[]` with status `failed` | `G3` with the test file path |
| dependency-cruiser JSON | `summary.violations[]`: `from`, `rule.name`, and `cycle` members | The ID in the rule name's leading token, with `from`. For a cycle, one violation per member |
| knip JSON | `files` and `issues[]` (`file`, `exports`, `types`, `enumMembers`, `dependencies`, `devDependencies`) | `G10` with the file for unused files, exports, types and enum members. `G10` with the manifest path and the package name for unused dependencies and devDependencies |

## 7. Testing Strategy

**Test File Structure:**

| Test File | Test Type | Target | Coverage Goal |
|-----------|-----------|--------|---------------|
| `scripts/gates/parsers.test.mjs` | Unit (`node:test`, no tool execution) | `scripts/gates/parsers.mjs` and the formatting and exit-code helpers of `report.mjs` | Every parser on output with findings, without findings and malformed, plus normalization, de-duplication and exit-code decision |

Run with `node --test scripts/`. The suite reads captured outputs from `scripts/gates/fixtures/`. It never runs `tsc`, ESLint, Vitest, dependency-cruiser or knip.

**Test functions** (names in Portuguese, following the repo's tests):

| Test Function | Description | Assertions |
|---------------|-------------|------------|
| `tsc: extrai um G1 por arquivo` | Text output with several errors in two files | Two violations `G1` with the repo-relative paths |
| `tsc: erro sem arquivo vira falha da ferramenta` | Output with a config-level error and no path | Reported as a crash of `tsc` |
| `eslint: no-unused-vars e no-explicit-any viram G2` | JSON with both rules in one file | One violation `G2` for the file |
| `eslint: mensagem com prefixo G5 vira G5` | JSON with a restricted-syntax message starting with `G5:` | Violation `G5` |
| `eslint: prefixo R1 também é reconhecido` | JSON with a message starting with `R1:` | Violation `R1` |
| `eslint: warning conta como violação` | JSON with severity 1 | The finding is reported |
| `vitest: arquivo com teste falho vira G3` | JSON with one failed and one passed test file | One violation `G3` for the failed file |
| `depcruise: regra G4 vira G4 no arquivo de origem` | JSON violation with rule name `G4-…` | `G4` with `from` |
| `depcruise: ciclo gera uma linha por membro` | JSON `no-circular` violation with a two-module cycle | Two `G9` violations, one per module |
| `depcruise: nome de regra sem prefixo é falha` | JSON violation with an unknown rule name | Reported as a crash of `depcruise` |
| `knip: arquivo, export e tipo sem uso viram G10` | JSON with each issue kind | `G10` per file |
| `knip: dependência sem uso traz o nome` | JSON with an unused dependency and devDependency | `G10 <manifest> <name>` for each |
| `normaliza caminhos absolutos e com barra invertida` | Absolute and relative paths | Repo-relative, forward slashes |
| `remove linhas duplicadas e ordena por passo e caminho` | The same finding reported twice | One line, stable order |
| `código de saída: 0, 1 e 2` | Combinations of violations and crashes | 0 when empty, 1 with violations, 2 with any crash even when violations exist |
| `cabeçalho usa singular e plural` | Counts 0, 1 and 3 | `ok`, `1 violação`, `3 violações` |

**Structure checks (no test files):** the end-to-end behavior of the command on planted violations is verified by running it, not by Vitest. The `kit-gates/` kit exercises the same command once F08 and F09 make the baseline pass.

## Assumptions and PRD Traceability

**Decisions taken in the interview:**
- Quality gates: `bash -n scripts/gates.sh`, `node --test scripts/` and `cd api && npm test`. `./scripts/gates.sh` itself and the kit are not gates for F07, because the current tree still violates several rules until F08 and F09 land.
- New devDependencies approved for both packages: `eslint`, `@eslint/js`, `typescript-eslint`, `globals`, `dependency-cruiser`, `knip`.
- ESLint uses the `recommended` presets with a strict `no-unused-vars` (args and caught errors included, no ignore pattern) and `no-explicit-any`.
- The Core/Full scope question was skipped: the PRD does not split F07.

**Defaulted decisions:**
- The project is greenfield for Foundations (F01, F02 and F04 are specified but not implemented, F07 is not either). F07 is itself a Foundation feature, so it proceeds without warning.
- Rule IDs are taken from rule names and messages, so F10 extends the gates by editing configs.
- Each tool runs from the folder that owns its config, except `tsc` and `dependency-cruiser`, which run from the root. No root `package.json`.
- Steps run sequentially. Parallel execution is the fallback if the ≤ 90 s target is missed.
- A missing `node_modules` exits 2, the same code as a tool crash.
- Unused dependency lines use the manifest path as the file (`G10 api/package.json left-pad`), as in the PRD.
- Fixtures for the aggregator tests live in `scripts/gates/fixtures/` (greenfield for `scripts/`, next to the test file).
- `ignoreDependencies` in the knip configs is allowed only for tools that npm scripts run and that knip cannot see. Each entry that the implementation adds must be justified in a comment next to it in the config.
- The stale `CLAUDE.md` rules (`any` to unblock delivery, `api/tests/`, `npm run migrate`) are ignored. The real conventions (`api/src/**/*.test.ts`, `prisma migrate deploy`, no suppressions) are followed.

**PRD block → spec section:**

| PRD block | Spec destination |
|---|---|
| Provides (gate runner and line format, tool configurations) | §1 Scope (output contracts), §2, §4 Component Overview, §5 Runner Contract |
| Capabilities (rule-to-tool mapping, tool installation and preflight, aggregator, exit codes, folder restrictions, no exclusions) | §3 Technical Decisions, §5, §6 Data Model |
| Experience (headers, consolidated list, runtime target) | §3 Steps and headers, §5 Output shape |
| Error Handling (none in the PRD for F07) | §5 Error handling (derived from Capabilities: exit codes and `GATES <tool> falhou ao executar`) |
