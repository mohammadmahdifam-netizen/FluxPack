# Private evaluation on Linux

Target Ubuntu 22.04 and 24.04, amd64 and arm64. CI covers temporary installations on all four runner types. Real multi-host operation remains unverified. See [transport profiles](TRANSPORT-FA.md) for paired deployment. Use an unprivileged account and a trusted TLS certificate. The installer uses a compatible Node.js 24+ or downloads [Node.js 24.24.0](https://nodejs.org/en/blog/release/v24.24.0) into ~/.local/share/fluxpack and checks the pinned SHA-256 before extraction. On Ubuntu this fallback needs curl or wget, trusted CA certificates, tar, gzip and sha256sum. The agent also requires npm registry access. Use a fresh main checkout for automatic setup. The original dev.4 ZIP predates this installer. Contributor tests with bash check.sh require Node.js 24+, npm and OpenSSL on PATH. Keep the source directory for maintenance. No root privileges required.

## Central server

    bash install.sh panel
    umask 077
    export FLUX_STATE="$HOME/.local/state/fluxpack"
    mkdir -p "$FLUX_STATE"
    chmod 700 "$FLUX_STATE"
    cd "$HOME/.local/share/fluxpack/panel"
    "$HOME/.local/share/fluxpack/bin/panel-node" server.mjs /absolute/fullchain.pem /absolute/privkey.pem "$FLUX_STATE"

Default 127.0.0.1:8443. Set BIND to the private management address before starting to accept remote agents. Use the certificate DNS name in HTTPS URLs. Authenticate as owner using the private owner.token in FLUX_STATE. Protect the file. Open /health with the same authentication. Use a single panel per directory. Ctrl+C stops the foreground service.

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
