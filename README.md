# FluxPack · 1.0.0-dev.4

Development build for private evaluation. Core 1.0.0 is frozen. The panel and agent are pre-release. [فارسی](README.fa.md) · [Install](INSTALL.md) · [Architecture](ARCHITECTURE.md) · [Security](SECURITY.md) · [Troubleshooting](TROUBLESHOOTING.md) · [Status](RELEASE-NOTES.md)

One HTTPS management console collects Linux interface counters and host health. SQLite persists samples, reports and events. Run the file codec locally. Optional paired agents carry up to eight fixed local TCP or UDP services over seven transports. [Transport setup in Persian](TRANSPORT-FA.md). Directly opening index.html shows a synthetic preview only. Never import bench-example.json as real data.

Use Node.js 24+ with node:sqlite. The agent needs npm and registry access during installation. Linux tests require Bash and OpenSSL.

    node check-core.mjs
    node --test core.test.mjs
    bash check.sh

## One-line private panel · Ubuntu 24.04 with systemd

    curl -fsSL --retry 3 https://raw.githubusercontent.com/mohammadmahdifam-netizen/FluxPack/17285a60fb987f26cbfb0656f422543aeb91f238/quick-panel.sh | sudo bash

Run as an administrator with curl. Omit sudo in a root shell. The installer pins the panel source, provisions Node if necessary and starts fluxpack-console.service as a restricted dynamic user. It verifies authenticated HTTPS, the database and the compression self-test before printing the local URL and certificate fingerprint. Run the same command again to check an existing quick installation. This does not upgrade it, import an earlier manual deployment or enroll agents.

From your computer use `ssh -N -L 8443:127.0.0.1:8443 USER@SERVER` and open https://127.0.0.1:8443 while SSH stays connected. Verify the self-signed certificate against the SHA-256 fingerprint shown in your SSH terminal before entering credentials. Sign in as owner with the password displayed by `sudo cat /var/lib/fluxpack-console/owner.token` on the host. Keep it private. The certificate lasts 365 days. The local listener does not accept remote agents directly. For managed certificates and remote agents follow [manual installation](INSTALL.md) instead. Do not start both panels on the same address.

## Manual installation on Ubuntu

Run one command per role with Git and curl or wget installed. On Ubuntu x64 and ARM64, install.sh automatically provisions a private, checksum-verified Node.js runtime if needed. No system Node.js changes are made. These commands create a fresh checkout. For an existing installation use the update procedure in INSTALL.md. Deployment copies program files. HTTPS credentials, enrollment and the two local service profiles must be configured separately.

    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-panel && bash FluxPack-panel/install.sh panel
    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-agent && bash FluxPack-agent/install.sh agent

[Core guide](CORE-FA.md) covers FLX1 reading and FLX2 writing. [Methods](METHODS.md) describes the report format, scoring, references and licenses. The 0.4 README and handoff describe the historical baseline only.
