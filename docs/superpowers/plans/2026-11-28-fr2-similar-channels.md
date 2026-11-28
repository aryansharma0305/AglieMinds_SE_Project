# FR-2 Similar Channels Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task. Track checks here.

**Goal:** Implement all four FR-2 requirements as `find_similar_channels`.
**Architecture:** Extend the live and fixture providers with channel reads, uploads playlist reads and channel search. A separate channel service builds profiles and reuses the existing Python scorer; MCP registers the read-only tool.
**Tech Stack:** Existing TypeScript, MCP SDK, Zod, Python/scikit-learn and Vitest; no new dependencies.
**Spec:** `Agile_Minds_SRS.pdf`, section 4.2, and `SecondBrain/projects/stage-2/stage-2-plan.md`.

## Global constraints

- At most 10 recent accessible uploads per profile; inspect only the first 10 uploads playlist entries and report short samples.
- At most 20 distinct candidate channels, excluding seed, and four discovery search pages. Configured search pages may lower this limit.
- Positive TF-IDF cosine scores only, descending with channel ID ties. Never use subscriber/view counts.
- References at most 2,048 characters; limit defaults to 10 with range 1 to 25; reject unknown fields.
- All network calls through the provider; offline fixtures, no writes or credentials in worker requests.
- Preserve the existing local Stage 1 edits and Obsidian workspace. Work on `feature/fr2-similar-channels`.

## Review focus

- Handle/ID URLs must resolve without arbitrary network access, and malformed input must differ from missing channels.
- Duplicate/seed-heavy search pages must terminate within four pages and profile at most 20 candidates.
- Missing uploads playlists and inaccessible videos must reduce evidence honestly, while network/quota failures remain errors.
- Empty/stop-word-only profiles must not gain invented scores or unrelated filler results.
- Actual MCP registration and Python worker must produce the documented result and preserve FR-1.

### Task 1: Reference and provider boundaries (FR-2.1, FR-2.2)

Files: `src/core/refs.ts`, `src/core/errors.ts`, `src/providers/{types,fixtureProvider,youtubeApi}.ts`, `fixtures/youtube.json`, `tests/channels.test.ts`.
Interfaces: `parseChannelRef(raw): {id:string}|{forHandle:string}`; `ChannelProvider` extends `YouTubeProvider` with `channelsList(ref)`, `searchChannels(params)` and `playlistItemsList(params)`.

- [x] Write reference and provider contract tests, run them and confirm the missing feature fails.
- [x] Implement ID/handle parsing, allowlisted URLs, `CHANNEL_UNAVAILABLE`, provider methods and synthetic channel fixtures.
- [x] Verify query filters, pagination and offline operation through real adapter tests with injected fetch.

### Task 2: Profiles and ranked discovery (FR-2.2 to FR-2.4)

Files: `src/services/channels.ts`, `tests/channels.test.ts`.
Interfaces: `ChannelDiscoveryService(provider: ChannelProvider, scorer: Scorer, searchPages: number)` exposes `findSimilarChannels(ctx, {channel_ref,limit})` returning `{data,coverage}`.

- [x] Add failing tests for caps, seed/duplicate exclusion, missing samples, empty profiles and stable positive ranking.
- [x] Implement uploads sampling, evidence reporting, bounded channel discovery and reuse `Scorer.keywords/rank`.
- [x] Run the new tests and existing suite; propagate provider/worker failures.

### Task 3: MCP, documentation and end-to-end verification

Files: `src/mcp/server.ts`, `src/index.ts`, `src/core/result.ts`, `README.md`, `scripts/smoke.ts`, `tests/channels-mcp.test.ts`, Stage 2 note and log.
Interfaces: `FindSimilarChannelsInput` strict schema; `buildServer(discovery, channels?)`; startup supplies the channel service in both transports.

- [x] Write failing MCP tests for discovery, schema bounds, success/errors and real Python ranking.
- [x] Register the read-only tool, include schema version/retryability in shared results and connect startup.
- [x] Document example, evidence limits and recovery; extend smoke to call channels.
- [x] Run `npm test`, `npm run typecheck`, `npm run build`, `npm run test:py`, `npm run smoke` and `git diff --check`.
- [x] Review FR-2.1 through FR-2.4 against code/tests; record actual verification in Stage 2.

## Execution record

- Stage 2 note written before feature code; user Stage 1 edits preserved.
- Created `feature/fr2-similar-channels` from the existing FR-1 branch, as FR-2 depends on it.
- Dependencies installed from existing lockfiles; baseline 23 tests and build passed before implementation.
- Ruling: use the current checkout and a separate branch so the user's existing Stage 1 changes stay visible. No worktree copy or reset.

- Task 1: complete. Adapter query/reference tests pass; fixture IDs preserve existing video fixtures.
- Task 2: complete. Bounded profile/discovery tests pass, including provider and worker failure cases.
- Task 3: complete. 90 TypeScript tests, 8 Python tests, typecheck, build, stdio smoke and diff whitespace check pass.
- Independent read-only review found handle shape validation and unscorable coverage issues; both reproduced with failing tests and fixed. The full suite passed afterwards.
- Live YouTube verification remains unperformed; fixture and injected-fetch coverage only.
- Ruling: shared FR-8 quota/caching is absent in the baseline and stays outside this feature, explicitly documented; no fake quota claims.
