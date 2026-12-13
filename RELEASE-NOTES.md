# 1.0.0-dev.3 · private evaluation

Development pre-release only. The protected codec remains 1.0.0. The draft panel requires Node.js 24+ with SQLite. Use fresh private state or an offline copy for migration.

## New in dev.3

Fixed TCP and UDP mappings, rollback of partially opened local groups, paired desired-state writes, scheduled throughput checks and JSON history. Local tests cover UDP boundaries on all seven built-in methods, dual-port forwarding, an occupied port and a simulated scheduling clock. The independent external applications are not shipped. The two sides can apply a requested change at different times.

## Transport evaluation

Seven internal modes passed a loopback test with distinct certificates and two simultaneous 70,001-byte random streams per mode, plus a short bidirectional throughput measurement. HTTPS activation, transfer, measurement and stop were exercised with two controller instances for TCP. Untrusted TCP client rejection was tested separately. The panel requests each side independently. FluxSplit separates directions into two connections to the same endpoint. Up to eight mappings can share a method. UDP messages are length-framed inside ordered streams. This can add latency under loss. The throughput test uses the first mapping. Stage the two ends on a private test network before further use.

## Linux validation

[Initial matrix](https://github.com/mohammadmahdifam-netizen/FluxPack/actions/runs/49120996224) passed on Ubuntu 22.04 and 24.04 with Node 24 and 26 for x64 and ARM64. Both QUIC cases are skipped on ARM64. See the run for this revision for the additional installed-process checks.

## Evidence

Local Windows x64, Node 26.15.0. Twelve Core tests, ten application tests and eighteen transport tests passed. These include loopback HTTPS, nine concurrent simulated reporting clients, expiry, retry after reporting silence with an advanced test clock, migration fixtures, retention, integrity checks, account permissions, role staging, agent update and code rollback. One run of 45 reports took 108 ms with process RSS 73 MiB at the end. This is a short test, not a capacity estimate. Preview navigation checked at 390 and 1366 CSS pixels across all five pages. No authenticated browser end-to-end run. GitHub and Telegram tests use mocks. No external notifications sent.

CORE-FA.md was 5945 bytes. Fast produced 2546 bytes, balanced 2359 and dense 2221. All three passed read-back. The synthetic 100 MiB Core fixture is separate.

## Remaining release gates

- Real systemd lifecycle, multi-host recovery, upgrade from a deployed instance, timer and restore drills. Check the Actions run for this exact revision before deployment.
- Full English localization, configurable time zones, per-agent installation guidance, detailed local error telemetry, service health beyond Core, full log browsing and rotation, warning explanations, dashboards for long-term performance and complete session controls.
- Client certificates for the management API, two-factor login, interactive password changes, managed secret storage, release notification and changelog UI. Telegram delivery and GitHub lookup require live validation.
- Signed release chain, verified downloads, unattended rollback, CI publication, project license decision, long-running memory and load tests, failure injection and production security review.
- Backhaul and Paqet are external service adapters only. Systemd was mocked. Neither external binary was installed or tested. Linux ARM64 lacks the selected QUIC binding. Weekly and monthly statistics require sufficient retained history. Rolling credentials resets the recent chart and current cumulative sample. Older daily aggregates remain.
