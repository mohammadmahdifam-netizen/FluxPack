# 1.0.0-dev.5 · Ubuntu install clarity and tunnel documentation

Developer pre-release. FluxPack Core 1.0.0 remains unchanged.

## What changed

- `bash install.sh panel` now says explicitly that it installs files/runtime only and does not start the web server.
- The Ubuntu systemd path is documented separately: `sudo bash quick-panel.sh` asks for a DNS hostname and matching TLS certificate/key, installs the restricted service, and verifies HTTPS health.
- Persian documentation now includes a panel-settings screenshot, desktop/mobile navigation steps, a tunnel-flow diagram, a comparison of the seven built-in transports, and clear Backhaul/Paqet status.
- Settings, installation, certificate renewal and manual loopback startup instructions have been clarified. The panel and agent report version `1.0.0-dev.5`.

## Validation

Run `FLUX_SMOKE=1 bash check.sh` for the local suite, including Core, panel, agent, seven transport, install/update/rollback and smoke coverage. The GitHub Actions workflow also contains an Ubuntu 24.04 systemd test for the quick panel installer.

## Known limitations

- Cross-host acceptance on independent public servers is not complete. Local transport tests do not guarantee Internet performance.
- The quick installer needs a DNS name and a valid matching certificate/key. Certificate renewals must be copied into the protected service directory and the service restarted; they are not automatic.
- Paqet data forwarding is not verified and remains disabled. Backhaul is a separately installed external engine.
- `bash install.sh panel` is a runtime/file installer, not a public web-panel installer. Use `quick-panel.sh` for the managed Ubuntu HTTPS service, or follow the manual foreground instructions in `INSTALL.md`.

## Previous pre-release

See the [dev.4 release](https://github.com/mohammadmahdifam-netizen/FluxPack/releases/tag/v1.0.0-dev.4) for earlier transport and ARM64 evaluation results.
