---
title: "The gates contract proves detection on a clean copy, because the real tree only passes after the refactor features"
author: Julio
date: 2026-12-07
branch: main
cost: { minutes: 41, tokens: 336154 }
id: l-947dca60
scope: repo
status: active
src: agent
touches:
  - docs/F07-gates-command/contract.md
  - docs/F07-gates-command/plan.md
  - docs/F07-gates-command/spec.md
  - docs/F04-centralized-configuration/contract.md
  - docs/F04-centralized-configuration/plan.md
  - docs/F04-centralized-configuration/spec.md
---

## Decided
The F07 contract tests every rule against a `clean-copy` (a repo copy where G1-G10 all pass) with one planted violation, instead of against the real tree. The criteria "gates exit 0 on main" and "the kit reports every violation as barrada" are not in the F07 contract: they need a passing baseline, which only exists after F08 and F09 refactor the code, so they are verified with those features.

## Tried and ruled out
Using the current tree as the baseline: it still violates G2, G4-G7, G9 and G10, so "exit non-zero" would hold for any input and the kit refuses to judge a failing baseline.

## Watch out
Until F08 and F09 land, `./scripts/gates.sh` is expected to fail on the real tree. That is not an F07 bug. Do not add the command or the kit as an F07 quality gate.

In the code: docs/F07-gates-command/contract.md (Prerequisites, `clean-copy`), docs/F07-gates-command/spec.md (Assumptions).
