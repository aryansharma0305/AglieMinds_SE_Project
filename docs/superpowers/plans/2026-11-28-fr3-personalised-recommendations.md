# FR-3 Personalised Recommendations Implementation Plan

**Goal:** Implement the approved [[stage-3-plan]] as a read-only MCP recommendation tool.

**Architecture:** Keep public discovery separate from account access. Read selected authorised sources through an account-provider interface, normalise metadata, and average unit-normalised source profiles equally in the private Python worker. Reuse bounded public discovery and the existing result envelope.

**Tech stack:** TypeScript, MCP SDK, Zod, Python, scikit-learn, Vitest and unittest.

**Spec:** `SecondBrain/projects/stage-3/stage-3-plan.md` and `Agile_Minds_SRS.pdf` section 4.3 (FR-3.1 through FR-3.5).

## Constraints and decisions

- Inspect at most 200 liked videos, 100 subscriptions, five owned playlists with 100 entries each, and 100 candidates per call. Deduplicate within each source.
- Give non-empty sources equal weight after normalisation. Report contributing, empty, unavailable and unselected sources, partial data and all caps.
- Exclude retrieved likes/selected-playlist videos; keep eligible subscribed-channel videos. Apply requested topic and primary-language filters; positive scores only, ties by video ID.
- Empty selected sources return `INSUFFICIENT_DATA` with topic/seed guidance; never label generic results personalised.
- Use an externally supplied short-lived OAuth bearer token in Node memory for live account reads; full login/refresh/disconnection is FR-6 and is not claimed here. Do not persist tokens, pass them to Python or accept them as tool inputs.
- Fixture tests make no live YouTube calls. Preserve FR-1/FR-2. Make Python launch paths work on this Windows checkout and Linux CI.
- No co-author trailers in commits or PR text.

## Review focus

- A large likes collection must not outweigh a smaller subscription/playlist source.
- Empty, inaccessible and partially available sources must remain distinguishable.
- Playlist IDs supplied by a caller must be verified as owned before reading their contents.
- Duplicates and page boundaries must not bypass source/candidate caps.
- Tokens, raw private collections and provider error bodies must not reach logs, MCP output or the worker.

## Task 1: Account-source adapters and portable verification

Files: `src/providers/types.ts`, `src/providers/accountProvider.ts`, `src/providers/fixtureProvider.ts`, `src/config/env.ts`, `tests/account-provider.test.ts`, existing worker test launch paths and scripts.

Interface: `AccountProvider` exposes paged `likedVideosList`, `subscriptionsList`, `ownedPlaylistsList` and `playlistItemsList`; no caller-supplied account selector. Live adapter uses the documented `myRating=like` and `mine=true` filters.

- [x] Add and run failing adapter tests for authorised endpoints, pagination, missing/expired access, sanitised failures and owned-only playlist selection.
- [x] Implement live and synthetic fixture adapters; make Python paths portable based on observed baseline failures.
- [x] Run adapter tests and existing suite; record results.

## Task 2: Equal-source scoring and bounded recommendations

Files: `worker/scorer.py`, `worker/test_scorer.py`, `src/worker/scoringClient.ts`, `src/services/accountProfile.ts`, `src/services/recommendations.ts`, `tests/recommendations.test.ts`.

Interfaces: `Scorer.rankProfile(sources, docs)` returns positive/zero candidate scores plus per-source scores and matched terms. `RecommendationService.recommend(ctx,args)` returns `{data,coverage}`. Source IDs are `likes`, `subscriptions`, `playlists`.

- [x] Write and run failing Python tests for equal source weight, repeated IDs, empty sources, stopwords and stable scores.
- [x] Add profile ranking with one shared TF-IDF vocabulary, per-document L2 normalisation, per-source mean then L2 normalisation, and equal-weight source cosine averages.
- [x] Write and run failing service tests for caps, ownership, missing/partial sources, filtering, exclusions, candidate bounds, errors and per-result source explanations.
- [x] Implement source collection and recommendation discovery using at most four public search pages; expose all omissions and caps.
- [x] Run targeted Python and TypeScript tests.

## Task 3: MCP integration, documentation and delivery

Files: `src/mcp/server.ts`, `src/index.ts`, `fixtures/youtube.json`, `tests/recommendations-mcp.test.ts`, `scripts/smoke.ts`, `README.md`, `.env.example`, stage 3 review note and Second Brain index/log.

- [x] Write and run failing real-worker MCP tests for strict input, all sources, empty data, repeated calls and compatibility with old tools.
- [x] Register `recommend_videos` with explicit selected sources, optional owned playlist IDs, topic/language and limit 1-25; connect live/fixture providers.
- [x] Add fixture smoke coverage and document usage, exact bounds, scoring, token setup/privacy and FR-6 limitations.
- [x] Run typecheck, build, full Vitest suite, Python suite, stdio smoke, dependency audit and diff checks.
- [x] Obtain an independent read-only review; address blocking findings with regression tests.
- [x] Commit without co-author trailers, push the feature branch, create a PR to main and verify its URL/head/check status. Do not merge it.
