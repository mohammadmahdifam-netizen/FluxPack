#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
printf '\033[38;5;85m\n  ◈  F L U X P A C K   |   1.0.0-dev.5\n  ──────────────────────────────────────\033[0m\n'
role=${1:-}
if [[ -z "$role" ]]; then
  printf '  1   Central dashboard\n  2   Headless metrics agent\n  3   Local archive utility\n\n'
  read -r -p '  Select [1-3] › ' role
fi
case "$role" in
  1) role=panel;;
  2) role=agent;;
  3) role=archive;;
  panel|agent|archive) ;;
  *) echo 'Expected panel, agent or archive' >&2; exit 2 ;;
esac
action=${2:-install}
case "$action" in
  install|update|rollback|uninstall) ;;
  *) echo 'Expected install, update, rollback or uninstall' >&2; exit 2 ;;
esac
umask 077
base="${HOME:?HOME required}/.local/share/fluxpack"
mkdir -p "$base/bin"
runtime="$base/node-v24.24.0"
usable(){
  command -v node >/dev/null 2>&1 &&
    node -e 'if(parseInt(process.versions.node)<24)process.exit(1);require("node:sqlite")' 2>/dev/null &&
    { [[ "$role" != agent ]] || npm --version >/dev/null 2>&1; }
}
bootstrap(){
  case "$(uname -s)-$(uname -m)" in
    Linux-x86_64) arch=x64; digest=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
    Linux-aarch64|Linux-arm64) arch=arm64; digest=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
    *) echo 'Install Node.js 24+ with SQLite and npm for this platform.' >&2; exit 1 ;;
  esac
  echo "Preparing private Node.js 24.24.0 ($arch) for FluxPack"
  work=$(mktemp -d "$base/.runtime.XXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  url="https://nodejs.org/dist/v24.24.0/node-v24.24.0-linux-$arch.tar.gz"
  if command -v curl >/dev/null; then
    curl -q --proto '=https' --proto-redir '=https' -fsSL --retry 2 --connect-timeout 15 --max-time 240 "$url" -o "$work/node.tgz"
  elif command -v wget >/dev/null; then
    wget --https-only -T 30 -t 3 -O "$work/node.tgz" "$url"
  else
    echo 'Install curl or wget and ca-certificates, then retry.' >&2; exit 1
  fi
  (cd "$work" && printf '%s  node.tgz\n' "$digest" | sha256sum -c -) || { echo 'Node.js checksum failed. Installation stopped.' >&2; exit 1; }
  mkdir "$work/runtime"
  tar -xzf "$work/node.tgz" --strip-components=1 --no-same-owner -C "$work/runtime"
  (export PATH="$work/runtime/bin:$PATH"; usable) || { echo 'Node.js runtime check failed.' >&2; exit 1; }
  mv -T "$work/runtime" "$runtime"
}
if ! usable; then
  export PATH="$runtime/bin:$PATH"
  if ! usable; then
    if [[ -e "$runtime" ]]; then echo "Check damaged runtime at $runtime" >&2; exit 1; fi
    bootstrap
    hash -r
    usable || { echo 'Unable to start private Node.js' >&2; exit 1; }
  fi
fi
exe=$(node -p 'process.execPath')
"$exe" deploy.mjs "$role" "$action"
if [[ "$action" != uninstall ]]; then
  ln -sfnT "$exe" "$base/bin/$role-node"
  printf 'FluxPack runtime: %s\n' "$base/bin/$role-node"
fi
if [[ "$role" == panel && "$action" == install ]]; then
  printf '%s\n' \
    'Runtime installed. The HTTPS panel is not running yet.' \
    'For a complete Ubuntu systemd install, run as root: bash quick-panel.sh (or sudo bash quick-panel.sh).' \
    'The quick installer asks for a DNS name and its matching TLS certificate and key.' \
    'For manual or loopback-only startup, follow INSTALL.md.'
fi
