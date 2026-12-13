# Troubleshooting

| Symptom | Check |
|---|---|
| Core hash mismatch | Stop. Recover the exact frozen files from the original trusted package. Never update the expected hash to suppress the error. |
| TLS failure | Verify certificate chain, DNS name, clock and CA. Check BIND and the private management address. |
| 401 or 429 | Check the account, wait a minute after repeated failures and close stale browser sessions. |
| 403 on registration | Invitation expired, consumed or rotated. Stop the agent, rotate in the panel, secure the old token and pending file separately and enroll once with the new invitation. |
| No metrics | Confirm the Linux interface exists, permissions on its counters and agent.token mode 0600. The first reading establishes a baseline. |
| Empty file statistics | Run operations.mjs with the same state directory. Direct Core CLI work remains private. |
| Missing score | Check the selected weights and missing numeric fields. A failed or untested method receives no score. |
| Database failure | Stop duplicate writers, check permissions and space, verify a snapshot and restore to a fresh location. |
| Installer refuses update | Check for custom files, .staging or .previous. Preserve state before moving any directory. |
| No Telegram or GitHub result | Check the private environment and outgoing connectivity. The release checker requires a public repository with a stable release. |
