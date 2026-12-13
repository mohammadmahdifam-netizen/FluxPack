#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/home"
for tool in bash dirname mkdir mktemp uname curl sha256sum tar gzip mv ln rm; do
  ln -s "$(command -v "$tool")" "$tmp/bin/$tool"
done
isolated(){ HOME="$tmp/home" PATH="$tmp/bin" bash install.sh "$@"; }
base="$tmp/home/.local/share/fluxpack"
# Reject corrupted downloads before extraction.
mkdir "$tmp/bad"
printf '#!/bin/bash\nexit 0\n' > "$tmp/bad/curl"
chmod +x "$tmp/bad/curl"
if HOME="$tmp/home" PATH="$tmp/bad:$tmp/bin" bash install.sh panel >"$tmp/result" 2>&1; then exit 1; fi
grep -q 'checksum failed' "$tmp/result"
test ! -e "$base/node-v24.24.0"
test ! -e "$base/panel"
isolated panel
test -f "$base/panel/server.mjs"
"$base/bin/panel-node" -e 'require("node:sqlite");console.log(process.version)'
# An unusable system node and unavailable network must reuse the private runtime.
printf '#!/bin/bash\nexit 1\n' > "$tmp/bin/node"
chmod +x "$tmp/bin/node"
unlink "$tmp/bin/curl"
isolated archive
"$base/bin/archive-node" "$base/archive/fluxpack.mjs" selftest
HOME="$tmp/home" PATH="$base/node-v24.24.0/bin:$PATH" bash install.sh agent
test -f "$base/agent/agent.mjs"
echo 'Verified bootstrap without system Node, integrity rejection, reuse and agent deployment'
