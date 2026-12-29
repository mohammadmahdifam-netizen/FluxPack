#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
umask 077
mkdir "$tmp/src"
cp package*.json *.mjs index.html FONT-LICENSE.txt install.sh bench-example.json "$tmp/src/"
cd "$tmp/src"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=fluxpack.internal' -addext 'subjectAltName=IP:127.0.0.1,DNS:fluxpack.internal' -keyout ../test.key -out ../test.crt 2>/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj '/CN=FluxPackTestCA' -addext 'basicConstraints=critical,CA:TRUE' -keyout ../ca.key -out ../ca.crt 2>/dev/null
for role in service entry; do
  openssl req -new -newkey rsa:2048 -nodes -subj "/CN=$role" -keyout "../$role.key" -out "../$role.csr" 2>/dev/null
  echo 'basicConstraints=critical,CA:FALSE' > ../leaf.ext
  if [[ "$role" == service ]]; then echo 'subjectAltName=IP:127.0.0.1,DNS:fluxpack.internal' >> ../leaf.ext; fi
  openssl x509 -req -in "../$role.csr" -CA ../ca.crt -CAkey ../ca.key -CAcreateserial -days 1 -extfile ../leaf.ext -out "../$role.crt"
done
cp ../test.crt ../invalid.crt
cp ../test.key ../invalid.key
npm ci --ignore-scripts --no-audit --no-fund
node check-core.mjs
NODE_EXTRA_CA_CERTS="$tmp/test.crt" node --test test.mjs core.test.mjs transport.test.mjs
panel_install=$(HOME="$tmp/home" bash install.sh panel)
printf '%s\n' "$panel_install"
grep -F 'Runtime installed. The HTTPS panel is not running yet.' <<< "$panel_install"
test -f "$tmp/home/.local/share/fluxpack/panel/store.mjs"
HOME="$tmp/home" bash install.sh agent
test -f "$tmp/home/.local/share/fluxpack/agent/agent.mjs"
test -f "$tmp/home/.local/share/fluxpack/agent/fluxpack.mjs"
HOME="$tmp/home" bash install.sh archive
node "$tmp/home/.local/share/fluxpack/archive/fluxpack.mjs" selftest
test ! -e "$tmp/home/.local/share/fluxpack/agent/index.html"
if [[ "${FLUX_SMOKE:-0}" == 1 ]]; then
  HOME="$tmp/home" NODE_EXTRA_CA_CERTS="$tmp/test.crt" node installed-smoke.mjs
  HOME="$tmp/home" FLUX_STATE="$tmp/state" bash install.sh panel update
  node backup.mjs verify "$tmp/home/.local/share/fluxpack"/before-update-*
  node backup.mjs restore "$tmp/home/.local/share/fluxpack"/before-update-* "$tmp/restored"
  cmp "$tmp/state/owner.token" "$tmp/restored/owner.token"
  HOME="$tmp/home" bash install.sh panel rollback
  HOME="$tmp/home" bash install.sh panel uninstall
  test -f "$tmp/home/.local/share/fluxpack/panel.disabled/server.mjs"
fi

node check-core.mjs
node --test core.test.mjs
