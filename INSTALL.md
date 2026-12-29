# FluxPack installer and operations

Development pre-release for Ubuntu 22.04/24.04, x64/ARM64. CI exercises temporary installs on these platforms; deployment between independent hosts has not been accepted yet. Use a trusted TLS certificate and follow [the tunnel guide](TRANSPORT-FA.md).

**Important:** `bash install.sh panel` installs application files and the private Node.js runtime only. It does not start a web server or create a systemd service. For an Ubuntu HTTPS service, run `sudo bash quick-panel.sh` from a fresh repository checkout; it asks for the DNS name and matching TLS certificate/key, then enables and health-checks the service. For manual or loopback-only operation, use the foreground command under [Central server](#central-server).

If the role installer printed `panel install OK`, that step succeeded: the code and runtime are installed under the invoking user's home directory, but no web server is listening yet. From that checkout, run `bash quick-panel.sh` as root, or `sudo bash quick-panel.sh` as a regular account, after preparing the DNS name and certificate. The quick installer validates the certificate, copies the TLS identity into its protected service directory, creates and starts the systemd service, then verifies panel health.

For a Let's Encrypt certificate on a host where port 80 is available, one option is:

```bash
sudo apt update
sudo apt install -y certbot
sudo certbot certonly --standalone -d panel.example.org
```

Replace the example hostname. Its DNS record must point to this host, and TCP port 80 must be reachable during standalone validation. Use the resulting `fullchain.pem` and `privkey.pem` paths when the quick installer prompts.

The role installer uses a compatible Node.js 24+ or downloads Node.js 24.24.0 into `~/.local/share/fluxpack` and checks its pinned SHA-256 before extraction. This fallback needs curl or wget, trusted CA certificates, tar, gzip and sha256sum. Agent installation also needs npm registry access. Keep the source checkout for maintenance. Contributor tests with `bash check.sh` require Node.js 24+, npm and OpenSSL on PATH.

## Deployment map

A panel-only installation is for administration and monitoring. A full tunnel deployment consists of one panel plus two independently configured agent hosts: `entry` and `service`. Install `panel` on the central host and `agent` on both tunnel hosts with `bash install.sh ROLE`. The quick Ubuntu panel installer asks for a DNS name and matching TLS certificate, binds to all interfaces and prints its HTTPS URL; allow TCP 8443 only from trusted networks. It installs no agents. Existing loopback-only quick installations are not automatically exposed or migrated. Manual panel installs default to `127.0.0.1`; set `BIND` to a management address reachable by the agents. Follow [TRANSPORT-FA.md](TRANSPORT-FA.md) to create per-pair profiles and select the same transport on both agents. Keep the final destination on the service host's loopback interface.

## Quick panel certificate renewal

The quick installer copies the TLS identity to `/opt/fluxpack-console`; automatic renewal of the original certificate does not update that copy. After renewal, verify the certificate and key match, then apply both while the service is stopped:

    sudo systemctl stop fluxpack-console
    sudo install -o root -g root -m 644 /etc/letsencrypt/live/panel.example.org/fullchain.pem /opt/fluxpack-console/cert.pem
    sudo install -o root -g root -m 600 /etc/letsencrypt/live/panel.example.org/privkey.pem /opt/fluxpack-console/key.pem
    sudo systemctl start fluxpack-console
    systemctl is-active fluxpack-console

Replace `panel.example.org` with the configured DNS name. Confirm the panel opens with a trusted HTTPS certificate after the service starts.

## Central server

This manual path stays in the foreground and listens only on `127.0.0.1:8443` by default. Replace both certificate paths. Use it for local testing or run it behind a separately configured trusted reverse proxy; do not expose it directly without TLS access controls.

```bash
bash install.sh panel
umask 077
export FLUX_STATE="$HOME/.local/state/fluxpack"
mkdir -p "$FLUX_STATE"
chmod 700 "$FLUX_STATE"
cd "$HOME/.local/share/fluxpack/panel"
"$HOME/.local/share/fluxpack/bin/panel-node" server.mjs /absolute/fullchain.pem /absolute/privkey.pem "$FLUX_STATE"
```

Set `BIND` to a private management address before starting if remote agents must connect. Use the certificate DNS name in HTTPS URLs. Authenticate as owner using the private `owner.token` in `FLUX_STATE`; protect the file. `/health` requires the same authentication. Use a single panel per directory. Ctrl+C stops this foreground server.

## Headless host

Create the agent in the panel. Run this in Bash on the target machine. Replace the example origin and eth0 with the correct values. Use a fresh private directory for the token.

    bash install.sh agent
    umask 077
    mkdir -p "$HOME/.config/fluxpack"
    cd "$HOME/.config/fluxpack"
    (set -C; read -rs -p 'Invitation: ' t && printf '%s\n' "$t" > agent.token)
    "$HOME/.local/share/fluxpack/bin/agent-node" "$HOME/.local/share/fluxpack/agent/agent.mjs" https://panel.example.org:8443 eth0 agent.token --enroll

Allow the first report to complete. On every subsequent start omit --enroll. For private PKI configure NODE_EXTRA_CA_CERTS with your CA certificate. Keep TLS verification enabled.

## Accounts and local archives

In the installed panel directory, with FLUX_STATE exported, use:

    "$HOME/.local/share/fluxpack/bin/panel-node" operations.mjs "$FLUX_STATE" user reader Viewer
    "$HOME/.local/share/fluxpack/bin/panel-node" operations.mjs "$FLUX_STATE" user reader remove
    "$HOME/.local/share/fluxpack/bin/panel-node" operations.mjs "$FLUX_STATE" compare /absolute/input
    "$HOME/.local/share/fluxpack/bin/panel-node" operations.mjs "$FLUX_STATE" pack /absolute/input /absolute/new.flx balanced
    "$HOME/.local/share/fluxpack/bin/panel-node" operations.mjs "$FLUX_STATE" verify /absolute/new.flx
    "$HOME/.local/share/fluxpack/bin/panel-node" operations.mjs "$FLUX_STATE" unpack /absolute/new.flx /absolute/new-output

Account creation prints a random password once, after the Core check line. Reissuing rotates it. Administrator can modify the panel, Operator can also submit reports, Viewer has read access. Local account management requires filesystem access. Compare creates three temporary archives and removes them. Ensure enough temporary storage. Pack and unpack require fresh destinations.

## User services

Templates use the role-specific Node links created by install.sh. Copy only the relevant fluxpack-ROLE.service from the extracted source into ~/.config/systemd/user. For the panel create ~/.config/fluxpack/panel.env with CERT, KEY, BIND and FLUX_STATE as separate KEY=value lines using absolute paths. Optional FLUX_BOT, FLUX_CHAT and FLUX_REPO (owner/repo) enable Telegram and public release lookup. Set mode 600. For the agent complete enrollment first. In agent.env set PANEL, DEVICE and TOKEN_FILE. Run `systemctl --user daemon-reload` then `systemctl --user enable --now fluxpack-panel.service` or the corresponding agent unit. Persistent operation requires a running user manager. Templates have not been tested under systemd.

## Backups and recovery

    "$HOME/.local/share/fluxpack/bin/panel-node" backup.mjs backup "$FLUX_STATE" "$HOME/private-snapshot"
    "$HOME/.local/share/fluxpack/bin/panel-node" backup.mjs verify "$HOME/private-snapshot"
    "$HOME/.local/share/fluxpack/bin/panel-node" backup.mjs restore "$HOME/private-snapshot" "$HOME/restored-state"

Destinations must be new. Stop the panel before switching FLUX_STATE to the restored directory. Verify login, health and agent credentials. Restoration can reactivate previously revoked access. Rotate secrets as needed. Backups include database and owner.token. Store TLS material, environment files and agent keys separately. To schedule daily backups install both backup units and enable fluxpack-backup.timer in the same user manager. Monitor space and archive snapshots separately. There is no automatic snapshot deletion.

## Upgrade and rollback

Stop services first. Preserve a private copy of old code and state. For 0.4 copy the old state to a fresh private directory and move the previous installation aside. Install into a clean location, launch against the copy and check counts. First open imports agents.json and console.json. Old agent keys remain valid until rotated. Revert to the original installation and untouched data for a 0.4 rollback.

For subsequent builds run `bash install.sh panel update` from the new extracted source with FLUX_STATE set. Panel update takes a database snapshot. Agent update uses `bash install.sh agent update`. Files outside the role manifest block update. Each update preserves one .previous directory. Check /health and sample arrival after restart. If necessary stop and run `bash install.sh panel rollback` or `bash install.sh agent rollback`. This swaps code only. Restore a compatible snapshot separately if needed. Disable the service before `bash install.sh agent uninstall` or `bash install.sh panel uninstall`. This renames the installed directory to .disabled for recovery. No state or user service files are erased.
