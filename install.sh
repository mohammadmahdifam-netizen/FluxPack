#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
printf '\033[38;5;85m\n  ◈  F L U X P A C K   |   1.0.0-dev.4\n  ──────────────────────────────────────\033[0m\n'
role=${1:-}
if [[ -z "$role" ]]; then
  printf '  1   Central dashboard\n  2   Headless metrics agent\n  3   Local archive utility\n\n'
  read -r -p '  Select [1-3] › ' role
fi
case "$role" in
  1) role=panel;;
  2) role=agent;;
  3) role=archive;;
esac
node -e 'if(Number(process.versions.node.split(".")[0]) < 24)process.exit(1)' || { echo 'Node.js 24+ required' >&2; exit 1; }
exec node deploy.mjs "$role" "${2:-install}"
