# Project Submission 3 — testing

Project 1: YouTube Video Intelligence MCP Server, Agile Minds. Execution date: **2026-12-03 (Asia/Kolkata)**. See the [submission plan](../brain/projects/submission-3-testing/submission-3-testing-plan.md), [traceability matrix](traceability.md), [defect log](defects.md) and [review](../brain/projects/submission-3-testing/submission-3-testing-review.md).

The course calls this directory `docs/`; this repository uses `DOCS/` consistently with its SRS, design and ADRs. The three Markdown reports here are the requested documentation deliverables.

## 1. Requirements and scope

The screenshot requires an offline automated suite covering unit, integration, system FR-1 to FR-5, negative and security tests; a testing report and skill evaluation; `skills/video-to-playlist/SKILL.md`; a defect log with regressions; an updated traceability matrix and Stage 3 review in `brain/`.

The baseline already contained 23 Vitest files: **360 passed, 10 intentionally skipped database cases**. Eighteen Python unit tests also passed. We retained that suite. Audit found no new failing product behavior; it found missing direct FR-1 service assertions and a missing repository skill. We added eight FR-1 tests, a missing-language/bounds/M>T MCP negative case, and extended the existing playlist constraints test with the SRS AT-05 total of 7,200 seconds (the original 3,600-second case remains). No runtime implementation was changed. The skill and documentation close submission artifact gaps. The additional MCP case checks missing language, invalid duration/item bounds, M>T and a forged approval flag before provider reads or writes.

Authoritative behavior: [SRS](Agile_Minds_SRS.pdf), sections 4.1–4.5, 6.1 and 6.3; [design](Agile_Minds_Design_Document.pdf); [README](../README.md). Requirement-by-requirement links are in the [matrix](traceability.md).

## 2. SDLC and test strategy

| Phase | Work and exit evidence |
| --- | --- |
| Requirements analysis | Read screenshot/SRS; inventory implementation, existing tests, skill resources and historical reviews. |
| Test planning/design | Record approved plan before additions; map every FR-1–FR-5 subrequirement; identify gaps before adding cases. |
| Baseline execution | Run unchanged suite and Python tests; separate environmental failures from defects. |
| Targeted implementation | Add missing FR-1 tests, extend AT-05, create skill with explicit workflow/output contract; no duplicate suite or production refactor. |
| Verification/regression | Focused tests, full TypeScript/Python suites, typecheck/build, real stdio smoke, skill tabletop evaluations, brain/link checks and diff review. |
| Review and handoff | Log findings and limitations; update traceability and brain; feature branch for human review before merge/submission. |

Unit tests isolate normalization, references, constraints, analytics and ranking; integration tests exercise real services with injected provider responses and the real Python worker where appropriate. System tests call tools through the actual MCP SDK; the stdio smoke launches the composition root. Fixture OAuth and playlist writers replace Google, while the local HTTP approval server and its security checks remain real. Provider HTTP contract tests inject `fetch` responses and assert request URLs, parts and source selection. They do not contact YouTube.

Test data: [synthetic YouTube fixture](../fixtures/youtube.json), controlled per-test fixture objects, [quiz fixture](../fixtures/quiz/python-basics.json). No real account collection is required. Server code writes protocol messages to stdout and diagnostics to stderr. Existing subprocess tests exercise the real Python JSON-lines protocol.

## 3. Environment and reproduction

Local environment: macOS, Node **v24.11.0**, Python worker virtual environment, dependencies from `package-lock.json` and `worker/requirements.txt`. Exact worker Python/scoring versions and command outcomes are in [execution evidence](testing-results/execution.json). Tests need permission to spawn Python and bind ephemeral loopback ports. No API key, Google login, browser automation or live write is required.

```sh
npm ci
python3 -m venv .venv
.venv/bin/pip install -r worker/requirements.txt
npm run typecheck
npm run build
YOUTUBE_PROVIDER=fixture npm test
npm run test:py
npm run smoke
npm run check:brain
git diff --check
```

Do not overwrite a working virtual environment unnecessarily. `PYTHON_BIN` can select an existing interpreter with the pinned worker packages. Smoke forces fixture provider, memory credentials and no browser opening itself.

Database checks are separate:

```sh
docker compose -f compose.quota.yml up -d --wait
npm run test:quota:integration
docker compose -f compose.quota.yml down
```

Only use the test compose file and isolated test database. This session could not run those checks: the Docker daemon socket was absent. The ten cases remain explicitly skipped in the ordinary suite. Previous stage claims about database execution are historical, not evidence of this run.

## 4. Test inventory and cases

Every row below identifies executable cases; use `npx vitest run <file> -t '<name fragment>'` for a focused run. The [Vitest summary](testing-results/vitest-summary.json) gives per-file executed/skipped counts. Python tests use `npm run test:py`.

| Case group | Level / inputs | Expected result and executable evidence |
| --- | --- | --- |
| TC-U01 | Unit: IDs/YouTube URL variants, unsafe hosts, language/duration metadata | Equivalent forms resolve; unsafe/malformed forms fail; missing fields stay null. [unit.test.ts](../tests/unit.test.ts), `parseVideoRef`, `metadata normalisation`. |
| TC-V01 | FR-1 service: >100 candidates, repeated IDs/page tokens | Inspect <=100 unique candidates and <=4 pages; omit seed/duplicates, report caps. [discovery.test.ts](../tests/discovery.test.ts), `stops at 100 unique`, `stops after four pages`. |
| TC-V02 | FR-1 service: en-GB, es audio/en fallback, unknown language, zero scores, missing video | Only declared matching positive results; correct excluded/unavailable counts and no padding. Same file, `uses declared audio language`. |
| TC-V03 | FR-1 service: equal scores, missing metadata, empty seed, unavailable seed, provider failures | ID tie order; honest nulls/evidence; INVALID_INPUT vs VIDEO_UNAVAILABLE vs INSUFFICIENT_DATA; propagate failures. Same file, remaining tests; Python tests for actual scores. |
| TC-C01 | FR-2 integration/system: channel ID/handle, missing uploads, 20-candidate/10-upload caps | Repeatable positive profiles, ID ties, honest gaps; malformed and unavailable differ. [channels.test.ts](../tests/channels.test.ts), [channels-mcp.test.ts](../tests/channels-mcp.test.ts). |
| TC-R01 | FR-3 integration/system: likes/subscriptions/owned playlists, empty/inaccessible sources, limits | Equal non-empty source weights, deduplication/exclusions, private-owner isolation, selected-source evidence and fallback. [recommendations.test.ts](../tests/recommendations.test.ts), [recommendations-mcp.test.ts](../tests/recommendations-mcp.test.ts), [account-provider.test.ts](../tests/account-provider.test.ts). |
| TC-E01 | FR-4 service/system: duplicate videos; durations 5/10/20/40/41 min; missing/zero durations | Six distinct videos, separate subscription count; mean 1,392 sec, median 1,200 sec; bins [1,1,1,1,1]; missing category/duration counts. [engagement.test.ts](../tests/engagement.test.ts), `deduplicates combined videos`. |
| TC-E02 | FR-4 dates/snapshots: half-open periods, zero baseline, no timestamps, expiry/account changes | No invented like dates; zero baseline percentage null; unavailable comparisons labelled; consent/owner/15-minute retention enforced. Same file, timestamp/snapshot tests. |
| TC-P01 | FR-5 constraints: T=3,600 and 7,200; L=1,200; en; public/private/live/unknown/region fixtures | Every accepted item and total fits, stable positive order, exclusions and private preview; impossible exact 7,000 sec/60-sec per-video limit gives NO_FEASIBLE_PLAYLIST and zero writes. [playlists.test.ts](../tests/playlists.test.ts), `fits every limit`, `returns NO_FEASIBLE_PLAYLIST`. |
| TC-P02 | FR-5 writes: exact approved revision, repeated/concurrent keys, changed durations | One verified playlist in approved order; repeated identical key returns same operation; changed content, insufficient quota and changed eligibility cannot write. Same file, approval/creation group. |
| TC-S01 | Security: missing/cancelled/forged/expired/wrong-account approval; disconnect during writes | Zero unauthorized writes; account-scoped state; no model approval route. [playlists.test.ts](../tests/playlists.test.ts), [auth.test.ts](../tests/auth.test.ts), [fr7.test.ts](../tests/fr7.test.ts). |
| TC-S02 | Security/system: hostile HTML metadata, forged CSRF, cross-origin and bad Host requests | Escaped HTML; same-origin POST/CSRF/Host enforced; decision single-use. [playlists-mcp.test.ts](../tests/playlists-mcp.test.ts), `approval page escapes metadata`, `DNS rebinding`. |
| TC-N01 | Negative/recovery: partial insertion, uncertain landed write, revoked/expired tokens, provider errors | Truthful partial/uncertain state; reconciliation and fresh approved resume add only missing items; no blind replay. [playlists.test.ts](../tests/playlists.test.ts), [quota.test.ts](../tests/quota.test.ts), [auth.test.ts](../tests/auth.test.ts). |
| TC-SYS01 | Actual stdio MCP server process: FR-1–FR-5 plus FR-9–FR-11 | Tool discovery, matching results, account analysis, fixture sign-in, local approval, verified create and quiz pass. [smoke.ts](../scripts/smoke.ts). Automated fixture approval is test-harness simulation only. |
| TC-PY01 | Real TF-IDF preprocessing/ranking/profile/comparison/topic graph | Deterministic positive similarity, ties/missing text, balanced sources and supported links. [test_scorer.py](../worker/test_scorer.py). |
| TC-Q01 | Infrastructure integration: real Redis/Mongo transactions/recovery | Ten cases in [quota.integration.test.ts](../tests/quota.integration.test.ts); NOT RUN locally (Docker daemon unavailable). Memory/fake-upstream quota tests run normally. |
| TC-REG01 | Wider existing regression suite: comparisons, paths, quizzes, HTTP transport | All existing tests retained and rerun; see [execution summary](testing-results/vitest-summary.json). |

Negative and security tests are named within feature files; they do not need duplicate category folders. Service fakes establish business-rule behavior; real-worker MCP tests and stdio smoke supply boundary evidence. We do not claim statement/branch coverage percentages: no instrumentation coverage report was collected.

## 5. Execution results

Final command results are recorded in [execution.json](testing-results/execution.json): typecheck, build, Vitest, Python, stdio smoke, brain checks, skill validation and diff checks passed. Navigation checks found zero broken local links. The brain checker reports one non-failing warning for the pre-existing empty/missing `brain/resources/` directory. The baseline had 360 passing TypeScript tests; the final result is **370 passing, 10 skipped** after eight new FR-1 cases, one MCP constraint-validation case and one additional AT-05 parameter case. The saved report confirms actual totals; do not add passed suite counts (Vitest's suite-level totals can include skipped groups).

The initial restricted run failed at `listen EPERM 127.0.0.1` and caused downstream failures in dependent approval tests. An unchanged rerun with loopback access passed all 360 regular baseline tests. This is ENV-01 in the [defect log](defects.md), not a repaired application bug.

Two temporary mutations validated the new FR-1 tests: allowing 101 candidates failed the 100-candidate test; bypassing the language filter failed the declared-language test. Source was restored before the passing focused/full runs. These were deliberate test-strength checks, not discovered runtime defects. Results: [mutations.json](testing-results/mutations.json).

## 6. Product skill evaluation

The required [video-to-playlist skill](../skills/video-to-playlist/SKILL.md), version **1.0.0**, now exists separately from the server's read-only guidance resource. It links distilled brain knowledge and requirement IDs. A symlink under `.claude/skills/` follows the repository's existing discovery convention.

The independent baseline tabletop exposed omissions in seed-summary/discovery order and success reporting. A fresh evaluator then applied the skill to all seven SK-14 cases. [Cases/rubric](../skills/video-to-playlist/evals/cases.md), [results](../skills/video-to-playlist/evals/results.md), and preserved traces there identify inputs, version/hash, expected versus actual behavior, and the scope of evidence. These are simulated tool-response evaluations, not a claim that an LLM ran a live YouTube workflow. Existing automated tests separately verify proposal, approval, quota rejection, malicious HTML handling and recovery enforcement.

## 7. Entry/exit criteria and residual work

Entry: requirements and fixtures available, Node/worker packages installed, clean baseline understood, test plan recorded. Local exit: every regular test green, no unexpected skips, typecheck/build/Python/smoke/brain checks pass, seven skill scenarios evaluated, required reports linked and defects tied to regressions. CI now also runs the existing brain/skill structural checker.

Before course submission/merge: human PR review; run the ten database cases with Docker available; separately perform any required live demonstration with an authorized test account and explicit local approval. This session does not claim a live run, remote CI execution, publication, quantitative performance/coverage certification, or human-reviewed quiz answers. Broader SRS obligations such as Nock interception, a global external-network deny guard, scheduled live checks and the older missing brain-ingest/research-note work remain outside this focused screenshot submission and are explicitly tracked in [traceability](traceability.md).
