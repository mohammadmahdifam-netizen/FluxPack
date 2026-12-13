#!/usr/bin/env bash
# Keep the call last so a truncated download cannot start an installation.
fluxpack_panel_install() (
  set -euo pipefail
  umask 077
  export PATH=/usr/sbin:/usr/bin:/sbin:/bin
  unset NODE_OPTIONS NODE_PATH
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
  if [[ ! -e "$app" ]]; then
    [[ ! -e "$unit" && ! -e "$state" && ! -L "$state" && ! -e /var/lib/private/fluxpack-console ]] || fail 'Existing unit or data detected. No changes made.'
    echo '1/3 · Downloading pinned FluxPack panel'
    git init -q "$tmp/src"
    git -C "$tmp/src" fetch -q --depth=1 https://github.com/mohammadmahdifam-netizen/FluxPack.git "$rev"
    git -C "$tmp/src" -c advice.detachedHead=false checkout -q --detach "$rev"
    [[ $(git -C "$tmp/src" rev-parse HEAD) == "$rev" ]] || fail 'Unexpected source revision.'
    HOME="$tmp" bash "$tmp/src/install.sh" panel
    base="$tmp/.local/share/fluxpack"
    "$base/bin/panel-node" -e 'const s=require("node:net").createServer();s.on("error",()=>{console.error("127.0.0.1:8443 is unavailable. Existing services were left untouched.");process.exit(1)});s.listen(8443,"127.0.0.1",()=>s.close())'
    mkdir -p /opt
    stage=$(mktemp -d /opt/.fluxpack-console.XXXXXXXX)
    trap 'rm -rf -- "$tmp" "$stage"' EXIT
    install -m 755 "$base/bin/panel-node" "$stage/node"
    install -m 644 "$base"/panel/* "$stage/"
    printf '%s\n' "$rev" > "$stage/revision"
    echo '2/3 · Creating local TLS identity'
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 365 -subj '/CN=localhost' -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' -keyout "$stage/key.pem" -out "$stage/cert.pem"
    chmod 600 "$stage/key.pem"
    chmod 644 "$stage/cert.pem"
    chmod 755 "$stage"
    mv -T "$stage" "$app"
  fi
  [[ -f "$app/revision" && $(cat "$app/revision") == "$rev" ]] || fail "Unmanaged installation at $app. No files replaced."
  cat > "$tmp/unit" <<'UNIT'
[Unit]
Description=FluxPack private HTTPS panel
After=network.target

[Service]
DynamicUser=yes
StateDirectory=fluxpack-console
StateDirectoryMode=0700
WorkingDirectory=/opt/fluxpack-console
LoadCredential=tls.key:/opt/fluxpack-console/key.pem
Environment=BIND=127.0.0.1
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
        curl -q --config - --noproxy '*' -fs --max-time 3 --cacert "$app/cert.pem" https://127.0.0.1:8443/health |
        "$app/node" -e 'let s="";process.stdin.on("data",x=>s+=x).on("end",()=>{if(!s)process.exit(1);const h=JSON.parse(s);if(h.db!==1||!h.core?.ok)process.exit(1)})'; then
        echo 'FluxPack ready · https://127.0.0.1:8443 · owner'
        echo "Show password privately: sudo cat $state/owner.token"
        echo 'From your computer: ssh -N -L 8443:127.0.0.1:8443 USER@SERVER'
        openssl x509 -in "$app/cert.pem" -noout -fingerprint -sha256 -enddate
        exit 0
      fi
    fi
    sleep 1
  done
  fail 'Health check failed. Inspect journalctl -u fluxpack-console -n 30'
)
fluxpack_panel_install
