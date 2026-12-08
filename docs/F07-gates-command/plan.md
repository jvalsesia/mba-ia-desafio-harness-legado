# Implementation Plan: Gates Command

**Prerequisites:**
- Node.js 22.12+ (required by `knip`), Bash and Git available on PATH
- Network access to the npm registry to install the new devDependencies once
- `api/` and `web/` dependencies installed (`npm install` in each) so the tool binaries exist
- Existing `api/tsconfig.json`, `web/tsconfig.json` and `api/vitest.config.mts`, which this feature builds on
- No schema change, no new runtime dependency and no change in `api/src/` or `web/src/`

### Stage 1: Tool installation and rule configs

**1. Install the tools** - Add the six approved devDependencies (`eslint`, `@eslint/js`, `typescript-eslint`, `globals`, `dependency-cruiser`, `knip`) to both `api/` and `web/`, updating each lockfile without touching runtime dependencies (spec §3).

**2. Type-check coverage** - Review `api/tsconfig.json` and `web/tsconfig.json` so that G1 covers every `.ts` and `.tsx` file under `api/src` and `web/src`, changing a file only if some source is not covered (spec §4).

**3. ESLint configs** - Create the flat configs of `api/` and `web/` with the `recommended` presets, the strict unused-variable rule, the explicit-`any` rule and the G5 selector array that excludes only each package's `src/config/` folder (spec §3).

**4. API architecture rules** - Create the dependency-cruiser config of `api/` with the G4, G6, G7 and G9 rules, type-only dependencies enabled and no exclusion besides `node_modules` (spec §3).

**5. Front architecture rules** - Create the dependency-cruiser config of `web/` with the G8 and G9 rules under the same conditions (spec §3).

**6. Dead-code configs** - Create the knip configs of `api/` and `web/` with the entry points of spec §3, reporting unused files, exports, types, enum members and dependencies, and excluding no path under `src/`.

### Stage 2: Aggregator and command

**7. Parsers** - Implement the pure parsing module that turns the output of `tsc`, ESLint, Vitest, dependency-cruiser and knip into violations with rule ID, repo-relative file and optional dependency, including rule-ID extraction from rule names and messages (spec §6).

**8. Aggregator** - Implement the Node runner that executes the nine steps in order without stopping, prints each header and the tool's short output, treats unusable tool output as a crash, collapses duplicates, prints the `== violações ==` list and chooses exit code 0, 1 or 2 (spec §5).

**9. Command entry point** - Create the executable `scripts/gates.sh` that resolves the repository root, refuses to run without `api/node_modules` and `web/node_modules` printing `rode ./scripts/up.sh primeiro`, and hands over to the aggregator (spec §5).

### Stage 3: Tests of the aggregator

**10. Parser tests and fixtures** - Capture representative outputs of each tool as fixtures and write the `node:test` cases for every parser, path normalization and duplicate collapsing (spec §7).

**11. Report logic tests** - Add the cases for header wording (`ok`, singular, plural), ordering, crash handling and the exit-code decision (spec §7).
