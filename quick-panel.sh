#!/usr/bin/env bash
# Keep the call last so a truncated download cannot start an installation.
fluxpack_panel_install() (
  set -euo pipefail
  umask 077
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin
  unset NODE_OPTIONS NODE_PATH
  if [[ -t 1 && -z ${NO_COLOR:-} ]]; then
    bold=$'\033[1m'
    green=$'\033[38;5;85m'
    cyan=$'\033[36m'
    reset=$'\033[0m'
  else
    bold=''
    green=''
    cyan=''
    reset=''
  fi
  fail(){ echo "FluxPack: $*" >&2; exit 1; }
  [[ $EUID == 0 ]] || fail 'Run the installer as root (sudo bash).'
  [[ -d /run/systemd/system ]] || fail 'This installation requires Ubuntu with systemd.'
  case "$(uname -m)" in x86_64|aarch64) ;; *) fail 'Requires x86_64 or ARM64.' ;; esac
  exec 9>/run/fluxpack-console.lock
  flock -n 9 || fail 'Another installer is already running.'
  app=/opt/fluxpack-console
  state=/var/lib/fluxpack-console
  unit=/etc/systemd/system/fluxpack-console.service
  rev=8767e28b03818c550d5ed93b5e954565c2242203
  tmp=$(mktemp -d)
  trap 'rm -rf -- "$tmp"' EXIT
  if ! command -v git >/dev/null || ! command -v openssl >/dev/null || ! command -v curl >/dev/null || [[ ! -s /etc/ssl/certs/ca-certificates.crt ]]; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends git ca-certificates openssl curl
  fi
  if [[ -e "$app" ]]; then
    [[ -s "$app/hostname" ]] || fail 'Existing loopback-only installation found. Back it up and migrate it manually before enabling direct access.'
    domain=$(cat "$app/hostname")
    [[ -z ${PANEL_DOMAIN:-} || "$PANEL_DOMAIN" == "$domain" ]] || fail "Installed domain is $domain; changing it requires a managed migration."
  else
    domain=${PANEL_DOMAIN:-}
    cert=${PANEL_CERT:-}
    key=${PANEL_KEY:-}
    if [[ -z "$domain" && -r /dev/tty ]]; then
      read -r -p 'Panel DNS name (for example panel.example.org): ' domain </dev/tty
    fi
    if [[ -z "$cert" && -r /dev/tty ]]; then
      read -r -p 'TLS full-chain certificate path: ' cert </dev/tty
    fi
    if [[ -z "$key" && -r /dev/tty ]]; then
      read -r -p 'TLS private key path: ' key </dev/tty
    fi
    [[ "$domain" =~ ^([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\.([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?))*$ && ${#domain} -le 253 ]] || fail 'PANEL_DOMAIN must be a DNS hostname.'
    [[ "$cert" == /* && -r "$cert" ]] || fail 'PANEL_CERT must be an absolute readable certificate path.'
    [[ "$key" == /* && -r "$key" ]] || fail 'PANEL_KEY must be an absolute readable private-key path.'
    openssl x509 -in "$cert" -noout -checkhost "$domain" -checkend 0 >/dev/null || fail 'TLS certificate is invalid, expired or does not cover PANEL_DOMAIN.'
    cert_pub=$(openssl x509 -in "$cert" -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum | cut -d' ' -f1)
    key_pub=$(openssl pkey -in "$key" -passin pass: -pubout -outform DER | sha256sum | cut -d' ' -f1)
    [[ -n "$cert_pub" && "$cert_pub" == "$key_pub" ]] || fail 'TLS certificate and private key do not match or the key is encrypted.'
  fi
  if [[ ! -e "$app" ]]; then
    [[ ! -e "$unit" && ! -e "$state" && ! -L "$state" && ! -e /var/lib/private/fluxpack-console ]] || fail 'Existing unit or data detected. No changes made.'
    echo '1/3 · Downloading pinned FluxPack panel'
    git init -q "$tmp/src"
    git -C "$tmp/src" fetch -q --depth=1 https://github.com/mohammadmahdifam-netizen/FluxPack.git "$rev"
    git -C "$tmp/src" -c advice.detachedHead=false checkout -q --detach "$rev"
    [[ $(git -C "$tmp/src" rev-parse HEAD) == "$rev" ]] || fail 'Unexpected source revision.'
    HOME="$tmp" bash "$tmp/src/install.sh" panel
    base="$tmp/.local/share/fluxpack"
    "$base/bin/panel-node" -e 'const s=require("node:net").createServer();s.on("error",()=>{console.error("0.0.0.0:8443 is unavailable. Existing services were left untouched.");process.exit(1)});s.listen(8443,"0.0.0.0",()=>s.close())'
    mkdir -p /opt
    stage=$(mktemp -d /opt/.fluxpack-console.XXXXXXXX)
    trap 'rm -rf -- "$tmp" "$stage"' EXIT
    install -m 755 "$base/bin/panel-node" "$stage/node"
    install -m 644 "$base"/panel/* "$stage/"
    install -m 644 "$cert" "$stage/cert.pem"
    install -m 600 "$key" "$stage/key.pem"
    printf '%s\n' "$domain" > "$stage/hostname"
    printf '%s\n' "$rev" > "$stage/revision"
    echo '2/3 · Installing verified TLS identity'
    chmod 755 "$stage"
    mv -T "$stage" "$app"
  fi
  openssl x509 -in "$app/cert.pem" -noout -checkhost "$domain" -checkend 0 >/dev/null || fail 'Installed TLS certificate is expired or does not cover the configured domain.'
  [[ -f "$app/revision" && $(cat "$app/revision") == "$rev" ]] || fail "Unmanaged installation at $app. No files replaced."
  cat > "$tmp/unit" <<'UNIT'
[Unit]
Description=FluxPack HTTPS panel
After=network.target

[Service]
DynamicUser=yes
StateDirectory=fluxpack-console
StateDirectoryMode=0700
WorkingDirectory=/opt/fluxpack-console
LoadCredential=tls.key:/opt/fluxpack-console/key.pem
Environment=BIND=0.0.0.0
ExecStart=/opt/fluxpack-console/node server.mjs cert.pem ${CREDENTIALS_DIRECTORY}/tls.key /var/lib/fluxpack-console
Restart=on-failure
RestartSec=5
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
UMask=0077

[Install]
WantedBy=multi-user.target
UNIT
  if [[ -e "$unit" ]]; then
    cmp -s "$tmp/unit" "$unit" || fail 'Service has custom settings. Refusing to overwrite.'
  else
    install -m 644 "$tmp/unit" "$unit"
  fi
  echo '3/3 · Starting service and checking authenticated HTTPS'
  systemctl daemon-reload
  systemctl enable --now fluxpack-console.service
  for i in {1..20}; do
    if systemctl is-active --quiet fluxpack-console.service && [[ -s "$state/owner.token" ]]; then
      if printf 'user = "owner:%s"\n' "$(cat "$state/owner.token")" |
        curl -q --config - --noproxy '*' --resolve "$domain:8443:127.0.0.1" -fs --max-time 3 "https://$domain:8443/health" |
        "$app/node" -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>{if(!s)process.exit(1);const h=JSON.parse(s);if(h.db!==1||!h.core?.ok)process.exit(1)})'; then
        printf '\n%b%bFluxPack is ready%b\n' "$bold" "$green" "$reset"
        printf '  %bPanel%b:    https://%s:8443\n' "$cyan" "$reset" "$domain"
        printf '  %bUsername%b: owner\n' "$cyan" "$reset"
        if [[ -t 1 ]]; then
          printf '  %bPassword%b: %s\n' "$cyan" "$reset" "$(cat "$state/owner.token")"
        else
          printf '  Password is stored privately at %s/owner.token\n' "$state"
        fi
        printf '  Allow inbound TCP port 8443 only from trusted networks.\n'
        openssl x509 -in "$app/cert.pem" -noout -fingerprint -sha256 -enddate
        exit 0
      fi
    fi
    sleep 1
  done
  fail 'Health check failed. Inspect journalctl -u fluxpack-console -n 30'
)
fluxpack_panel_install
