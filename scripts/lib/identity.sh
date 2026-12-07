#!/usr/bin/env bash
# Adaptador Bash da identidade por cópia (F01). Deve ser "sourced":
#   source scripts/lib/identity.sh && balcao_identity
# Exporta BALCAO_SLUG, BALCAO_WORKTREE, BALCAO_API_PORT, BALCAO_WEB_PORT,
# BALCAO_API_URL, BALCAO_WEB_URL, BALCAO_DB_NAME e BALCAO_UPLOAD_DIR.
# Compatível com Bash 3.2 e com `set -euo pipefail` no chamador.

balcao_identity() {
  local dir out line key val

  if ! command -v node >/dev/null 2>&1; then
    echo "ERRO: node não encontrado. Pré-requisitos: Docker, Git, Node.js 22+." >&2
    return 127
  fi

  dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
  out="$(node "$dir/identity.mjs")" || return $?

  while IFS= read -r line; do
    key="${line%%=*}"
    val="${line#*=}"
    case "$key" in
      SLUG|WORKTREE|API_PORT|WEB_PORT|API_URL|WEB_URL|DB_NAME|UPLOAD_DIR)
        export "BALCAO_${key}=${val}"
        ;;
    esac
  done <<< "$out"
}
