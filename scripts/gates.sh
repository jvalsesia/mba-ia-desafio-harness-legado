#!/usr/bin/env bash
# Roda todos os gates do harness: tipos, lint, testes, regras de arquitetura e
# código morto. Não para na primeira falha e termina com uma linha por violação.
# Saída: 0 limpo, 1 com violações, 2 se uma ferramenta ou os pré-requisitos falharam.
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$RAIZ"

for pasta in api web; do
  if [ ! -d "$pasta/node_modules" ]; then
    echo "rode ./scripts/up.sh primeiro" >&2
    exit 2
  fi
done

exec node scripts/gates/report.mjs
