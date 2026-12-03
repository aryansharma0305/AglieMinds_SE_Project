# Automated test inventory

Run `YOUTUBE_PROVIDER=fixture npm test` from the repository root after installing Node and Python worker dependencies. `npm run test:py` runs the 18 worker unit tests; `npm run smoke` launches the real MCP stdio server with fixture OAuth/playlist writes. No Google credentials are needed. Local HTTP cases require loopback socket access.

| Category | Existing files used for submission evidence |
| --- | --- |
| Unit | `unit.test.ts`, `channels.test.ts`, `engagement.test.ts`, `quota.test.ts`, `../worker/test_scorer.py` |
| Integration | `discovery.test.ts`, service suites, `account-provider.test.ts`, `comparison-provider.test.ts`, real-worker `*-mcp.test.ts` |
| System FR-1 | `channels-mcp.test.ts` (similar-video call), `../scripts/smoke.ts` |
| System FR-2 | `channels-mcp.test.ts`, smoke |
| System FR-3 | `recommendations-mcp.test.ts`, smoke |
| System FR-4 | `engagement.test.ts` (actual MCP call), `fr7.test.ts` (both spellings), smoke |
| System FR-5 | `playlists-mcp.test.ts` (local HTTP approval + actual MCP), smoke |
| Negative | Malformed/unavailable inputs, missing fields, source caps, no feasible playlist, denied/expired authorization, quota/rate failures across feature suites |
| Security | `auth.test.ts`, `playlists.test.ts`, `playlists-mcp.test.ts`, `fr7.test.ts`: strict inputs, ownership, HTML escaping, CSRF/Origin/Host, single-use local approval, disconnect races, no blind write retries |
| Recovery (NFR-REL-01/02) | `playlist-recovery.test.ts`: the cases in `playlist-recovery.cases.ts` with the in-memory store: restart at each write boundary, concurrent creates, approval replay, wrong account |
| HTTP sessions and logs | `http-sessions.test.ts` (quiz ownership, expiry, Host checks), `logging.test.ts` (one safe line per tool call, rotation) |
| Load | `../scripts/soak.ts`: `npm run test:soak`, 60 minutes, fixture mode |
| Persistent-store integration | `quota.integration.test.ts`: 10 opt-in cases; `playlists.integration.test.ts`: the recovery cases with real MongoDB; `npm run test:quota:integration` after isolated Docker compose startup |
| Wider retained regressions | Comparison, topic-path, quiz and HTTP suites; no existing tests removed |

Provider APIs use injected fetch fakes, fixture providers or in-memory quota adapters. No live YouTube requests are intended. There is currently no global network-deny guard; do not substitute real credentials or live adapters into tests. Opt-in database tests contact only the configured test services.

The audit retained all existing tests, added eight FR-1 service cases and one MCP input-validation case, and parameterized the existing playlist constraints test for the SRS's 7,200-second total as well as 3,600 seconds. Full plan, named test cases, results, limitations and requirement mapping: [testing report](../DOCS/testing.md), [traceability](../DOCS/traceability.md), [defects](../DOCS/defects.md). Product skill evaluations: [seven scenarios and results](../skills/video-to-playlist/evals/results.md).
