# Stage 9 - Karan Mansuria's FR-9 review

I implemented FR-9 after writing [[stage-9-plan]]. I kept my heading changes in the plan. The new `compare_learning_sources` tool compares video/video, playlist/playlist and mixed sources without login or YouTube writes.

## What I completed

- FR-9.1: I read only the first 100 raw playlist entries in order, including duplicates and unavailable positions. Each side reports fetched, duplicate, unavailable and unexamined counts. Missing totals stay unknown and conflicting totals make the comparison partial.
- FR-9.2: I show source title/link, unique accessible video count, known duration total, unknown-duration count, channels, declared languages and publication-date range. Repeated accessible IDs only contribute once. Invalid durations and dates stay unknown.
- FR-9.3: I return shared/unique video IDs and topic terms. The Python worker fits both title/description documents together and returns repeatable TF-IDF cosine similarity between 0 and 1. Empty vectors return an unavailable score. The response explains that metadata overlap does not prove lesson coverage or teaching quality.

I added public playlist metadata and a separate public entry method in both providers. Public fixture reads cannot fall through to account playlist data. The existing quota/cache transport handles live reads, and the tool works through both stdio and HTTP. The README has an example and explains the limits and counts.

## What failed and changed

The first baseline run could not load Redis dependencies and could not open local test ports in the sandbox. I installed the existing locked dependencies and ran the local-server checks with the needed permissions. I did not change the dependency lockfile.

Tests found that the shared duration parser accepts bare P/PT as zero, and JavaScript rolls impossible dates forward. I added comparison-specific checks and regression tests so these values remain unknown.

Independent code review found missing-total completeness, inconsistent totals, fixture account/public mixing, malformed wire entry handling and an explicit videoNotFound error mapping. I reproduced these failures with tests and fixed them. I preserved the original public uploads adapter result shape so existing channel tests keep working.

## Checks and evidence

| Check | Result |
| --- | --- |
| `npm test` | 272 passed; nine opt-in Redis/MongoDB integration tests skipped |
| `npm run test:py` | 15 passed |
| `npm run typecheck` | Passed |
| `npm run build` | Passed |
| `npm run smoke` | Passed, including FR-9 mixed sources through the real stdio server |
| HTTP comparison | Passed through a real local Streamable HTTP connection in `tests/comparison-http.test.ts` |
| `git diff --check` | Passed |

FR-9 adds 43 TypeScript tests and three Python tests. The TypeScript coverage is in `tests/comparison.test.ts`, `tests/comparison-provider.test.ts`, `tests/comparison-mcp.test.ts` and `tests/comparison-http.test.ts`. The Python tests are in `worker/test_scorer.py`. These include real Python scoring, 100-entry boundaries, missing/duplicate entries, malformed wire slots, fixture isolation, safe errors and FR-8 cache/quota accounting with synthetic upstream responses.

I did not run live YouTube calls or the real Redis/MongoDB integration suite. Docker is installed but its daemon is not running, so those nine tests need a later container run. The existing worker uses English/ASCII term preprocessing; non-Latin-only text can have no usable vector, and the README explains this. Human review is still needed before merging. No PR was opened or merged during this work.
