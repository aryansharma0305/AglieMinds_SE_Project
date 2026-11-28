# FR-4 engagement analysis implementation plan

Spec: `SecondBrain/projects/stage-4/stage-4-plan.md`, SRS FR-4.1 to FR-4.6.

Keep the implementation in TypeScript and reuse FR-3's bounded, authorised collection. Preserve subscription creation and playlist addition dates in the adapters. Add `analyze_engagement` with explicit sources, optional owned playlist IDs, two non-overlapping UTC periods, and optional consented snapshot save/compare.

1. Add a small fixture-based test file covering distinct counts, duration boundaries, missing dates, UTC periods, caps and snapshot consent/account/expiry. Observe failure before implementation.
2. Extend existing collection to return private normalised records as well as profile text; FR-3 keeps its existing scoring path. FR-4 never needs the Python worker.
3. Calculate channel/category counts with denominators, known-positive duration mean/median/bins, separately labelled source trends and honest period comparisons. No inferred like dates or watch time.
4. Store only aggregate snapshot counts in bounded process memory, explicitly consented and checked against `channels.list(mine=true)`. Expire within 15 minutes (the SRS account-collection limit); restart discards snapshots. The supplied PDF references DR-03 without defining its period, so do not invent a longer retention policy.
5. Register the tool, add one MCP integration case and smoke assertion, document inputs and limits, and update the stage 4 review note.
6. Run focused tests during implementation, then one full regression run, typecheck/build and smoke. Get one concise independent review, fix major issues, commit without attribution trailers, push and open a PR to main.
