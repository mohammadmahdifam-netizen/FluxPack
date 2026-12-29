# FluxPack · 1.0.0-dev.5

Developer pre-release. Core 1.0.0 is frozen. The panel and agent are pre-release. [فارسی](README.fa.md) · [Install](INSTALL.md) · [Architecture](ARCHITECTURE.md) · [Security](SECURITY.md) · [Troubleshooting](TROUBLESHOOTING.md) · [Release notes](RELEASE-NOTES.md)

One HTTPS management console collects Linux interface counters and host health. SQLite persists samples, reports and events. Run the file codec locally. Optional paired agents carry up to eight fixed local TCP or UDP services over seven transports. [Transport setup in Persian](TRANSPORT-FA.md). Directly opening index.html shows a synthetic preview only. Never import bench-example.json as real data.

Use Node.js 24+ with node:sqlite. The agent needs npm and registry access during installation. Linux tests require Bash and OpenSSL.

    node check-core.mjs
    node --test core.test.mjs
    bash check.sh

## One-line HTTPS panel · Ubuntu 24.04 with systemd

    curl -fsSL --retry 3 https://raw.githubusercontent.com/mohammadmahdifam-netizen/FluxPack/main/quick-panel.sh | sudo bash

Run as an administrator with curl. Omit sudo in a root shell. The installer asks for the panel's DNS hostname and absolute paths to a matching, non-expired TLS certificate and private key. For a non-interactive install, supply them to `sudo env`:

    curl -fsSL --retry 3 https://raw.githubusercontent.com/mohammadmahdifam-netizen/FluxPack/main/quick-panel.sh | sudo env PANEL_DOMAIN=panel.example.org PANEL_CERT=/etc/letsencrypt/live/panel.example.org/fullchain.pem PANEL_KEY=/etc/letsencrypt/live/panel.example.org/privkey.pem bash

It pins the panel source, provisions Node if necessary and starts `fluxpack-console.service` as a restricted dynamic user bound to all interfaces. It verifies authenticated HTTPS, the database and the compression self-test before printing `https://YOUR-DOMAIN:8443` and the certificate fingerprint. In an interactive terminal it also displays the owner password; in non-interactive logs it prints only the private file path. Allow inbound TCP 8443 only from trusted networks and use a certificate trusted by browsers and agents. Existing loopback-only quick installs require a manual migration; the script refuses to silently expose them.

Open the printed HTTPS domain directly and sign in as owner. Keep the password private. The quick installer does not enroll agents or configure a tunnel.

The installer copies the certificate and key into its protected service directory; renewing the originals does not update the running panel. Follow [INSTALL.md](INSTALL.md#quick-panel-certificate-renewal) to apply a renewed pair safely.

## Complete panel and tunnel installation

The one-line command installs only the central web panel. A managed tunnel also needs an agent on each end: one `entry` host and one `service` host. Install the agent role on both hosts:

    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-agent
    cd FluxPack-agent
    bash install.sh agent

Repeat on the other host. Then create a separate private TLS identity for the pair, configure each agent's `FLUX_LINK` profile and enroll both agents from the panel. In the dashboard select the entry and service agents and apply the same allowed transport. Keep the service destination fixed to a local port; do not expose management or service ports publicly unless your network design requires it. Follow the [full installation guide](INSTALL.md) and [tunnel guide](TRANSPORT-FA.md) for certificates, profiles, services and port requirements.

## Manual installation on Ubuntu

`install.sh panel` installs the panel files and private Node.js runtime only; it does not start the HTTPS server or create a systemd service. For a live Ubuntu panel, use the quick HTTPS installer above. For manual or loopback-only use, follow the foreground server command in [INSTALL.md](INSTALL.md). Install agent and archive roles as needed with the commands below.

On Ubuntu x64 and ARM64, install.sh automatically provisions a private, checksum-verified Node.js runtime if needed. No system Node.js changes are made. These commands create a fresh checkout. For an existing installation use the update procedure in INSTALL.md.

If you already ran `bash install.sh panel` and saw `panel install OK`, the files were installed successfully; the web service simply has not been started. From that same checkout, prepare a valid certificate for your DNS name, then run `bash quick-panel.sh` as root (`sudo bash quick-panel.sh` from a regular account). No reinstall is needed.

    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-panel && bash FluxPack-panel/install.sh panel
    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-agent && bash FluxPack-agent/install.sh agent

[Core guide](CORE-FA.md) covers FLX1 reading and FLX2 writing. [Methods](METHODS.md) describes the report format, scoring, references and licenses. The 0.4 README and handoff describe the historical baseline only.
