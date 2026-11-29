# FR-9 Source Comparison Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Implement the complete read-only compare_learning_sources tool.
**Architecture:** Public provider reads feed a bounded comparison service. The existing Python worker compares two title/description documents; MCP exposes the standard envelope through both transports.
**Tech Stack:** TypeScript, Zod, MCP SDK, Python/scikit-learn, Vitest, unittest.
**Spec:** SecondBrain/projects/stage-9/stage-9-plan.md; Agile_Minds_SRS.pdf IF-05 and FR-9.1–9.3.

## Global Constraints

- Strict source_a/source_b objects with kind=video|playlist and ref length 1–2,048.
- First 100 raw playlist entries, original order; batches of at most 50 video IDs.
- Public reads only, shared FR-8 transport, no new dependencies.
- Known durations counted once; unknown values remain unknown.
- Deterministic TF-IDF on titles/descriptions only; empty vectors produce null scores.

## Review Focus

Malformed entries must consume the entry cap. Duplicate unavailable IDs must not inflate accessible totals. Missing playlist totals must not imply zero unexamined entries. Pagination loops must terminate. Provider/worker failures must remain errors.

### Task 1: Provider and scoring contracts

Files: src/core/refs.ts, src/providers/types.ts, src/providers/{youtubeApi,fixtureProvider,responseValidation}.ts, src/worker/scoringClient.ts, worker/scorer.py; tests/comparison-provider.test.ts, worker/test_scorer.py.
- [x] Write and run failing tests for safe playlist references, playlist metadata/counts, raw entry positions, unavailable/empty/identical/disjoint scoring and deterministic terms.
- [x] Add ComparisonProvider.playlistsList(id) and publicPlaylistItemsList(params), SearchPage.itemIds (nullable raw slots) and totalResults; keep existing providers compatible.
- [x] Add ComparisonScorer.compare(text_a,text_b), ComparisonScore and Python compare operation.
- [x] Run provider and Python tests; expect PASS.

### Task 2: Comparison service and MCP

Files: src/services/comparison.ts, src/mcp/server.ts, src/index.ts, tests/comparison.test.ts, tests/comparison-mcp.test.ts.
- [x] Write and run failing tests for every source pairing, cap/duplicates/missing data, input rejection, safe errors and result envelopes.
- [x] Implement ComparisonService.compare(ctx,{source_a,source_b}); validate both references before reads; retain raw slot counts; stop at 100 entries or pagination anomaly.
- [x] Summarise unique accessible videos, known duration, gaps, declared languages and valid publication dates; return shared/unique IDs, topic terms, score and versions.
- [x] Register compare_learning_sources with strict schemas and read-only annotations; wire the same service in HTTP/stdio.
- [x] Run comparison and existing tests; expect PASS.

### Task 3: Documentation and verification

Files: README.md, scripts/smoke.ts, fixtures/youtube.json, SecondBrain/projects/stage-9/fr9-review.md, SecondBrain/{index,log}.md.
- [x] Add offline public playlist fixtures and smoke coverage for mixed comparison.
- [x] Document input examples, counts, partial evidence, unknown values and scoring limits.
- [x] Run npm test, npm run test:py, npm run typecheck, npm run build, npm run smoke and git diff --check.
- [x] Review the whole change independently, fix material findings with regression tests, and record actual validation results.

## Execution record

Approved Stage 9 design reread; heading edits preserved. Native inline execution on feature/fr9-source-comparison; no worktree was created. No commits or publishing requested.

Review fixes: unknown totals always retain null unexamined; conflicting total observations force partial coverage; public fixture entry reads are isolated from account maps; malformed wire slots consume raw positions with endpoint-specific envelope validation; explicit standalone videoNotFound maps to VIDEO_UNAVAILABLE. Regression tests observed failing before fixes.

Final verification: npm test 272 passed/9 skipped; Python 15 passed; typecheck, build, real HTTP comparison and stdio smoke passed. Docker daemon unavailable, so real Redis/MongoDB integration tests not run. Final independent review findings all addressed with failing-then-passing regression tests.
