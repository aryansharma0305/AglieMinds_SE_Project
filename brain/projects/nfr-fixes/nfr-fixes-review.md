# NFR fixes - review

Aryan Sharma (AI-assisted) · 2026-12-03 · needs review by Jos and Karan

We compared the code with SRS section 5 and fixed four gaps.

| Gap | Fix |
| --- | --- |
| NFR-REL-01, NFR-REL-02 | Playlist previews, approvals and operations are in MongoDB in live mode. See [ADR-0009](../../../DOCS/adr/0009-durable-playlist-records.md) |
| NFR-SEC-06 | `cross-spawn` updated (lockfile only). CI runs `npm audit` and `pip-audit` on every PR |
| NFR-OBS-01 | One log line per tool call from `src/mcp/runTool.ts`. Daily log files, deleted after seven days |
| NFR-SEC-02 | Real HTTP sessions. A quiz made without login belongs to the session that made it |

## Checks
- Done: typecheck, build, `npm audit` and `pip-audit` (no known vulnerabilities).
- **Not run yet:** the new and changed tests, the smoke test, the MongoDB integration cases and the 60-minute load test (`npm run test:soak`). Do not count these requirements as verified until they pass.

## Good to know
- Calls that fail the input schema are rejected by the MCP SDK before our code, so they have no log line.
- `pip-audit` cannot filter by severity, so it fails on any known vulnerability.
- Operations are kept for 7 days. The SRS gives no number, so this is our choice.
- `main` still has to be protected with required checks in the GitHub settings.
