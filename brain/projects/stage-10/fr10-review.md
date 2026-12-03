# Stage 10 - Karan Mansuria's FR-10 review

I completed the FR-10 implementation after writing [[stage-10-plan]]. I added `connect_topics` and the exact-path handoff into our existing FR-5 preview, approval and playlist creation flow.

## What I implemented

- FR-10.1: strict topic inputs, equivalent-endpoint rejection, optional language and max_steps from one to ten with default five. Discovery shares one budget of at most 100 unique video IDs and four pages across both endpoints, respecting a smaller configured page limit. Raw missing IDs, duplicates and pagination problems are reported.
- FR-10.2: a jointly fitted TF-IDF graph in the private Python worker, then shortest-path selection with video-ID tie-breaking. Every video is public, confirmed non-live and has a known positive duration. Every neighbour and endpoint link needs positive evidence. Language uses a valid declared audio tag, or default language only when audio language is absent. Confirmed global blocks and known configured-region blocks are excluded.
- FR-10.3: ordered video metadata, total duration, link scores and matched terms, scoring version, evidence limits and suggested-order wording. A disconnected sample returns `NO_TOPIC_PATH` with coverage and recovery guidance. It never adds random connecting videos.

I added an optional `topic_path` to `propose_playlist` so saving preserves every selected ID in order. All FR-5 constraints still apply and the entire preview fails if any step cannot fit. Endpoints, ordered IDs and supporting terms/scores are bound to the approval fingerprint. The local page shows escaped endpoints, the suggested path order and link evidence. Only the real local approval flow can authorise creation.

Fresh checks before creation and recovery compare current eligibility, durations, link terms and scores. Recovery uses one accepted fresh full-path observation, cannot drop a bridge, and rejects changed membership/order or unrelated items before writing. Exact-path success verifies the entire ordered playlist, including absence of extra items.

## What failed and changed

I first ran the existing baseline: 272 TypeScript tests passed and nine container tests were skipped. I added failing tests before the new worker operation, service, MCP tool and exact-path saving changes.

Independent review found problems around changed link evidence, a second stale recovery read, changed playlist membership and extra-item verification. I reproduced them with regression tests and fixed them. Review also found missing raw search counts, malformed language tags, globally blocked videos and missing path details on the approval page. Those cases now have tests too.

The original graph code scanned the entire vocabulary for every pair. A 100-video regression exceeded the normal ten-second worker timeout. I changed it to intersect sparse term supports and sort only shared terms. That regression now passes. A separate local run with 100 documents and 150 distinct terms per document took 0.369 seconds and returned 5,150 supported links. This is one measured run, not a claim that the full performance percentile requirement was evaluated.

## Verification

| Check | Actual result |
| --- | --- |
| `npm test` | 335 passed, nine opt-in Redis/MongoDB tests skipped |
| `npm run test:py` | 18 passed |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run smoke` | Passed, including public path discovery, no-path error, exact preview, missing-approval rejection and approved path creation |
| Real Streamable HTTP | Passed, including the tool, preview and escaped local approval page |
| `git diff --check` | Passed |

FR-10 adds 63 TypeScript tests and three Python tests. Evidence is in `tests/topic-path.test.ts`, `tests/topic-path-mcp.test.ts`, `tests/topic-path-http.test.ts`, `tests/topic-path-playlists.test.ts` and `worker/test_scorer.py`.

## Limits and handoff

I did not call live YouTube or run the nine real database/container tests. Docker's daemon is not running here. The worker's current preprocessing mainly supports English/ASCII terms; unsupported topic text can produce no connecting path. Search is a bounded sample and metadata does not prove the teaching or prerequisite order is right.

I kept the FR-9 and existing feature tests passing. This work is on `feature/fr10-topic-path`, based on the FR-9 branch because PR #9 was still open when I started. The changes are local and uncommitted; I did not push or open a new PR. Human review is still needed before merging.
