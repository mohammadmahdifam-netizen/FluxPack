# FluxPack · 1.0.0-dev.4

Development build for private evaluation. Core 1.0.0 is frozen. The panel and agent are pre-release. [فارسی](README.fa.md) · [Install](INSTALL.md) · [Architecture](ARCHITECTURE.md) · [Security](SECURITY.md) · [Troubleshooting](TROUBLESHOOTING.md) · [Status](RELEASE-NOTES.md)

One HTTPS management console collects Linux interface counters and host health. SQLite persists samples, reports and events. Run the file codec locally. Optional paired agents carry up to eight fixed local TCP or UDP services over seven transports. [Transport setup in Persian](TRANSPORT-FA.md). Directly opening index.html shows a synthetic preview only. Never import bench-example.json as real data.

Use Node.js 24+ with node:sqlite. The agent needs npm and registry access during installation. Linux tests require Bash and OpenSSL.

    node check-core.mjs
    node --test core.test.mjs
    bash check.sh

## Initial installation on Ubuntu

Run one command per role with Git and curl or wget installed. On Ubuntu x64 and ARM64, install.sh automatically provisions a private, checksum-verified Node.js runtime if needed. No system Node.js changes are made. These commands create a fresh checkout. For an existing installation use the update procedure in INSTALL.md. Deployment copies program files. HTTPS credentials, enrollment and the two local service profiles must be configured separately.

    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-panel && bash FluxPack-panel/install.sh panel
    git clone --depth 1 --branch main https://github.com/mohammadmahdifam-netizen/FluxPack.git FluxPack-agent && bash FluxPack-agent/install.sh agent

[Core guide](CORE-FA.md) covers FLX1 reading and FLX2 writing. [Methods](METHODS.md) describes the report format, scoring, references and licenses. The 0.4 README and handoff describe the historical baseline only.
