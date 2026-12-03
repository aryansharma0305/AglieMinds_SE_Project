# Submission 3 traceability matrix

Updated 2026-12-03. Source: [SRS](Agile_Minds_SRS.pdf). Scope: screenshot deliverables and every FR-1–FR-5 subrequirement, with supporting authorization/quota/skill requirements. “Local verified” means executed fixture/service/MCP checks; it does not mean live YouTube acceptance. Fresh results: [testing report](testing.md), [execution](testing-results/execution.json), [per-file counts](testing-results/vitest-summary.json).

## Submission deliverables

| Screenshot requirement | Repository artifact | Evidence/status |
| --- | --- | --- |
| `tests/`: unit, integration, system FR-1–FR-5, negative, security | [tests inventory](../tests/README.md), existing feature suites, [new FR-1 gap tests](../tests/discovery.test.ts) | 370 regular Vitest tests locally verified; 10 infrastructure cases skipped. Python worker: 18 tests. |
| `docs/testing.md` or PDF | [DOCS/testing.md](testing.md) | Plan, cases, actual execution, skill evaluation and limitations. Existing `DOCS/` convention preserved. |
| `skills/video-to-playlist/SKILL.md` plus results | [skill](../skills/video-to-playlist/SKILL.md), [evaluation cases](../skills/video-to-playlist/evals/cases.md), [results](../skills/video-to-playlist/evals/results.md) | Versioned product workflow; seven independent tabletop cases plus automated server evidence. |
| `docs/defects.md` or Issues | [DOCS/defects.md](defects.md) | Artifact/coverage gaps, historical bugs tied to current regressions, environment findings. |
| Updated traceability and review in `brain/` | This matrix; [Stage 3 review](../brain/projects/submission-3-testing/submission-3-testing-review.md) | Plan precedes changes; review follows fresh execution. |

## FR-1: similar videos

Implementation: [discovery](../src/services/discovery.ts), [catalog](../src/services/catalog.ts), [reference parsing](../src/core/refs.ts), [scorer](../worker/scorer.py).

| Requirement | Executable evidence (test name fragment) | Status |
| --- | --- | --- |
| FR-1.1 seed resolution/metadata | [unit](../tests/unit.test.ts): `resolves equivalent form`, `prefers defaultAudioLanguage`; [FR-7](../tests/fr7.test.ts): `validates get_video`; [discovery](../tests/discovery.test.ts): `distinguishes malformed references` | Local verified |
| FR-1.2 <=100 candidates/4 pages and coverage | [discovery](../tests/discovery.test.ts): `stops at 100 unique`, `stops after four pages` | Local verified; added gap tests |
| FR-1.3 deterministic positive ranking, ties, missing text | [discovery](../tests/discovery.test.ts): `keeps ID tie order`, `empty seed`; [Python](../worker/test_scorer.py); [channel MCP](../tests/channels-mcp.test.ts): `still supports similar videos` | Local verified |
| FR-1.4 returned fields, reasons, unavailable/excluded counts | [discovery](../tests/discovery.test.ts): `keeps ID tie order`, `uses declared audio language`; [smoke](../scripts/smoke.ts) | Local verified |
| FR-1.5 declared language/no unrelated padding | [discovery](../tests/discovery.test.ts): `uses declared audio language`; [unit](../tests/unit.test.ts): `prefers defaultAudioLanguage` | Local verified; mutation detects filter bypass |

## FR-2: similar channels

Implementation: [channels](../src/services/channels.ts), [YouTube provider](../src/providers/youtubeApi.ts), [scorer](../worker/scorer.py).

| Requirement | Executable evidence (test name fragment) | Status |
| --- | --- | --- |
| FR-2.1 ID/handle references and distinct errors | [channels](../tests/channels.test.ts): `channel references`, `distinguishes malformed input`; [MCP](../tests/channels-mcp.test.ts): `keeps unavailable and malformed errors different` | Local verified |
| FR-2.2 <=10 uploads/20 candidates/bounded pages | [channels](../tests/channels.test.ts): `samples only the first ten unique upload entries`, `caps discovery at 20 unique candidates` | Local verified |
| FR-2.3 positive stable similarity/ID ties/no popularity | [channels](../tests/channels.test.ts): `stable ties`, `ignores popularity`; [MCP](../tests/channels-mcp.test.ts): `repeatable and unique topic matches` | Local verified |
| FR-2.4 evidence/sample gaps/unscorable handling | [channels](../tests/channels.test.ts): `punctuation and stopword-only`, `reports missing uploads evidence`; [MCP](../tests/channels-mcp.test.ts) | Local verified |

## FR-3: personalized recommendations

Implementation: [recommendations](../src/services/recommendations.ts), [account profile](../src/services/accountProfile.ts), [account provider](../src/providers/accountProvider.ts).

| Requirement | Executable evidence (test name fragment) | Status |
| --- | --- | --- |
| FR-3.1 authorized selected official API sources | [account provider](../tests/account-provider.test.ts); [recommendations](../tests/recommendations.test.ts): `uses all selected sources equally`, `never reads the contents of a playlist that is not owned` | Local verified |
| FR-3.2 source/candidate caps and omissions | [recommendations](../tests/recommendations.test.ts): `caps raw liked entries at 200`, `caps subscriptions at 100`, `at most 100 unique candidate videos`, `pagination loops` | Local verified |
| FR-3.3 equal nonempty sources/dedup/source evidence | [recommendations](../tests/recommendations.test.ts): `uses all selected sources equally`, `unselected, empty and inaccessible`; [Python](../worker/test_scorer.py) | Local verified |
| FR-3.4 topic/language/exclusions/explanations | [recommendations](../tests/recommendations.test.ts): `filters by declared language`, `topic filter even when upstream`; [MCP](../tests/recommendations-mcp.test.ts): `repeatable, explained recommendations` | Local verified |
| FR-3.5 no-source fallback, not generic personalization | [recommendations](../tests/recommendations.test.ts): `does not silently substitute public data`; [MCP](../tests/recommendations-mcp.test.ts): `honest fallback error` | Local verified |

## FR-4: engagement analysis

Implementation: [engagement](../src/services/engagement.ts), shared [account profile](../src/services/accountProfile.ts). FR-4.1 reuses the FR-3 collector whose raw-entry caps/ownership cases are tested above; the engagement tests verify the resulting summaries.

| Requirement | Executable evidence (test name fragment) | Status |
| --- | --- | --- |
| FR-4.1 selected sources/caps/missingness/completeness | [engagement](../tests/engagement.test.ts): `deduplicates combined videos`; shared [recommendations collector cases](../tests/recommendations.test.ts) | Local verified |
| FR-4.2 distinct counts/denominators/subscriptions separate | [engagement](../tests/engagement.test.ts): `honest duration and category totals`; [stdio smoke](../scripts/smoke.ts): distinct account counts | Local verified |
| FR-4.3 positive duration mean/median/bins/unknowns | [engagement](../tests/engagement.test.ts): `honest duration and category totals`, `zero-length videos` | Local verified |
| FR-4.4 genuine labelled timestamp basis | [engagement](../tests/engagement.test.ts): `uses labelled real timestamps`, `unknown timestamps` | Local verified |
| FR-4.5 UTC periods/absolute and percentage changes | [engagement](../tests/engagement.test.ts): `half-open UTC periods`, `undefined percentages from zero`; [FR-7 MCP](../tests/fr7.test.ts): `normalizes both engagement spellings` | Local verified |
| FR-4.6 consented owner-bound snapshot retention | [engagement](../tests/engagement.test.ts): `snapshot owner, selection and 15-minute expiry`, `checks expiry after slow reads`, `invalidates snapshots` | Local verified |

## FR-5: constraint-based playlists

Implementation: [playlists](../src/services/playlists.ts), [store](../src/services/playlistStore.ts), [tool schemas](../src/mcp/tools/accountAndPlaylists.ts), [approval web server](../src/web/localServer.ts), [playlist writer](../src/providers/playlistWriter.ts).

| Requirement | Executable evidence (test name fragment) | Status |
| --- | --- | --- |
| FR-5.1 required/bounded constraints; M<=T | [playlist MCP](../tests/playlists-mcp.test.ts): `rejects missing language, invalid bounds and M>T`, strict schemas; [topic path playlists](../tests/topic-path-playlists.test.ts): constraints; [skill E03/E04](../skills/video-to-playlist/evals/results.md) | Local verified plus tabletop clarification |
| FR-5.2 eligible unique public/non-live/region/duration items | [playlists](../tests/playlists.test.ts): `fits every limit`, `region-restricted videos`; [topic path playlists](../tests/topic-path-playlists.test.ts) | Local verified |
| FR-5.3 primary declared language, unknown excluded | [playlists](../tests/playlists.test.ts): `fits every limit`; [unit](../tests/unit.test.ts): audio-language precedence | Local verified |
| FR-5.4 bounded greedy plan/order/total/shortfall | [playlists](../tests/playlists.test.ts): `fits every limit`, `repeatable`; shared catalog cap tests in [discovery](../tests/discovery.test.ts) | Local verified; not a global-optimum claim |
| FR-5.5 infeasibility/exact totals/no relaxation | [playlists](../tests/playlists.test.ts): `NO_FEASIBLE_PLAYLIST without saving or writing`; [skill E04](../skills/video-to-playlist/evals/results.md) | Local verified plus tabletop |
| FR-5.6 bound proposal/revision/fingerprint/privacy | [playlists](../tests/playlists.test.ts): `flags non-private visibility`, `preview changed after approval`; [FR-7](../tests/fr7.test.ts): `owner-scoped preview/status` | Local verified |
| FR-5.7 only local user approval/no forged flags | [playlist MCP](../tests/playlists-mcp.test.ts): `without the user's approval`, `CSRF`; [playlists](../tests/playlists.test.ts): forged-CSRF/no-approval cases | Local verified |
| FR-5.8 expiry/cancel/account/edit/single use | [playlists](../tests/playlists.test.ts): `writes nothing when`, `approval cannot be decided twice`, `preview changed`; [auth](../tests/auth.test.ts) | Local verified |
| FR-5.9 pre-write recheck account/approval/eligibility/quota | [playlists](../tests/playlists.test.ts): `changed duration blocks creation`, `quota is short`, `during the quota check`, `async token retrieval` | Local verified |
| FR-5.10 exact approved content/order/title/privacy and verification | [playlists](../tests/playlists.test.ts): `creates exactly the approved playlist and verifies it`; [MCP](../tests/playlists-mcp.test.ts): `creates the approved playlist once`; [stdio smoke](../scripts/smoke.ts) | Local verified |
| FR-5.11 account-scoped saved operation/idempotency/concurrency | [playlists](../tests/playlists.test.ts): `repeated key`, `concurrent identical requests`, `operations are private`, partial/uncertain recovery group | Local verified |

## Skills, safety, acceptance and wider verification

| Requirement | Evidence/status |
| --- | --- |
| SK-01/02 (product skill subset) | [SKILL.md](../skills/video-to-playlist/SKILL.md), name/description and matching folder; brain citation; [CI](../.github/workflows/ci.yml) structural check. Human PR review pending. The later [brain-ingest follow-up](../skills/brain/brain-ingest/evals/evals.md) adds sourced intake and its evaluations; original Stage 1 research is not backdated. |
| SK-11 | [E01 trace](../skills/video-to-playlist/evals/results.md): metadata→similarity→proposal→local approval→create; actual server enforcement tested separately. |
| SK-12 | E01/E06: linked title/description basis, missing tags/full-video evidence disclosed; no scraping. |
| SK-13 | E01/E02/E04/E05/E07: count, time, channels, constraints, actual failure/partial states. |
| SK-14 | All seven cases and expected/actual results: [evaluations](../skills/video-to-playlist/evals/results.md). |
| NFR-SAF-01, NFR-SEC-01; AT-07/09/13/14 | [playlists](../tests/playlists.test.ts), [local-page MCP](../tests/playlists-mcp.test.ts), [auth](../tests/auth.test.ts), [FR-7](../tests/fr7.test.ts). No unauthorized write; account isolation/CSRF/escaping/recovery checked. |
| AT-01/02 | Reference variants, stable ranking and incomplete evidence: unit/discovery/channel and real-worker MCP suites. |
| AT-03/04 | Selected-source recommendation/analytics suites; exact count/bin/date/zero-baseline expectations. |
| AT-05/06 | Existing constraints case now parameterized at T=3,600/7,200, L=1,200, en; infeasible exact totals and no-write cases. |
| AT-08; FR-8; TQ-6 | [memory/fake-upstream quota](../tests/quota.test.ts), playlist pre-write block. Real persistent-store suite NOT RUN locally. |
| TQ-1/3/4/8 | Vitest/Python tests, real MCP and stdio system checks; [defects/regressions](defects.md). Quantitative statement/branch coverage not measured. |
| TQ-2 | Injected-fetch provider contracts and real worker covered; literal Nock interception/unmatched external-network deny guard not implemented; Linux persistent-store tests not rerun locally. Partial broader SRS compliance. |
| TQ-5 | Synthetic fixtures and injected upstreams used; smoke explicitly forces fixture. Global network-deny and scheduled live workflow not implemented; no live claims. |
| TQ-7; SDLC-09/10; AT-15 (video-to-playlist) | Version/hash, environment, baseline/skill traces, actual results, AI assistance and review limitations recorded. Evaluations of unrelated skills not repeated in this submission. |
| AT-16 | Existing tests and secret-scan CI; newly added brain/skill structural checker. Remote CI/branch protection/human review not independently verified this session. |
| FR-9/10/11; AT-19/20/21 | Existing comparison/topic-path/quiz suites and smoke retained. Human TQ-9 quiz-answer review and live acceptance remain pending. |

This matrix records actual coverage and open evidence, rather than marking the full SRS accepted solely because fixture tests pass.
