# Defect and regression log — Submission 3

Updated 2026-12-03. IDs below are local log identifiers, not invented GitHub Issues. Severity: major = missing required deliverable or safety/behavior risk; moderate = coverage/reporting gap. Current verification is in [testing results](testing.md) and [execution evidence](testing-results/execution.json).

## Findings from this submission

| ID / severity / status | Reproduction and observed cause | Resolution and regression/evaluation evidence |
| --- | --- | --- |
| S3-01 · major · resolved locally | Repository had an MCP workflow resource but no `skills/video-to-playlist/SKILL.md`. The resource explicitly says it does not install an Agent Skill. Baseline agent skipped `get_video`/`find_similar_videos`, and its successful response omitted channel distribution and full constraint checks. Cause: abbreviated resource guidance lacked SK-11–SK-13's complete orchestration/output contract. | Added version 1.0.0 [skill](../skills/video-to-playlist/SKILL.md) and discovery symlink. [Baseline and seven-case evaluation](../skills/video-to-playlist/evals/results.md); E01 verifies call order/grounded summary/channel counts, E02–E07 cover refusal and recovery. Tabletop scope, not live execution. |
| S3-02 · moderate · resolved locally | Existing FR-1 tests covered parsing, normalization, a real-worker MCP call and smoke, but did not directly assert discovery's 100-candidate/4-page boundaries or combined missing-language/unavailable/zero-score counts. No product failure reproduced. Cause: service-level coverage gap. | Added eight [discovery tests](../tests/discovery.test.ts). Deliberate 101-candidate and language-bypass mutations failed the relevant tests, then restored source passed. [Mutation evidence](testing-results/mutations.json). |
| S3-03 · moderate · resolved locally | The existing AT-05 constraint test used T=3,600; SRS AT-05 specifies T=7,200/L=1,200/en. Cause: acceptance fixture did not exercise the specified total. | Extended the same [playlist test](../tests/playlists.test.ts), `fits every limit at T=%i`, for both totals; no duplicate test implementation or behavior change. |
| S3-04 · moderate · resolved locally | Required consolidated testing, defect and traceability reports were absent; evidence was spread across FR review notes. Cause: feature-stage documentation had not been reconciled for course Submission 3. | Added [testing](testing.md), [traceability](traceability.md), this log, test inventory, [submission review](../brain/projects/submission-3-testing/submission-3-testing-review.md), index/log/navigation and compact run evidence. Existing brain/skill checker added to CI. |

## Historical product bugs with current regression evidence

These were reported fixed in earlier reviews; they are not claimed as newly discovered or independently re-diagnosed bugs. The current run re-executes their regressions.

| ID / status | Historical symptom and cause | Existing fix and regression |
| --- | --- | --- |
| HIST-01 · fixed; regression rerun | Malformed handles such as `@python-` accepted. Reference validation allowed invalid terminal punctuation. [FR-2 review](../brain/projects/stage-2/fr2-review.md). | Parser rejects malformed handle shapes while preserving supported international handles. [channels.test.ts](../tests/channels.test.ts): `rejects malformed handle shape`, `preserves supported international handle`. |
| HIST-02 · fixed; regression rerun | Punctuation/stopword-only channel profiles counted as zero matches instead of unscorable evidence. [FR-2 review](../brain/projects/stage-2/fr2-review.md). | Correct profile exclusion accounting. Same suite: `counts punctuation and stopword-only candidate profiles as unscorable`. |
| HIST-03 · fixed; regression rerun | Empty `GOOGLE_CLIENT_ID=` in example environment crashed startup. Empty optional configuration handling was inconsistent. [FR-5/6 review](../brain/projects/stage-5-6/fr5-fr6-review.md). | Empty optional OAuth config accepted; [auth.test.ts](../tests/auth.test.ts), configuration test. |
| HIST-04 · fixed; regression rerun | FR-1 tool accepted unknown input fields. Schema was not strict. [FR-5/6 review](../brain/projects/stage-5-6/fr5-fr6-review.md). | Strict object schemas in [server.ts](../src/mcp/server.ts). [playlist MCP](../tests/playlists-mcp.test.ts), `lists the account and playlist tools with strict schemas`, checks every exposed tool including similar videos; [FR-7 MCP](../tests/fr7.test.ts), `validates get_video before provider access`, verifies rejection at the read-tool boundary. |
| HIST-05 · fixed; regression rerun | Disconnect/account change could race asynchronous credential operations and playlist writes. Guards were insufficient after asynchronous waits. [FR-5/6 security follow-up](../brain/projects/stage-5-6/fr5-fr6-review.md). | Session/approval rechecked after quota/token waits and between inserts; disconnect invalidates pending authorization. [playlists.test.ts](../tests/playlists.test.ts): `during the quota check`, `disconnect occurs after the first item`, `after async token retrieval`; [auth.test.ts](../tests/auth.test.ts) disconnect races. |

## Environment findings and open acceptance evidence

| ID / status | Evidence, impact and next action |
| --- | --- |
| ENV-01 · resolved for execution | Restricted sandbox blocked `listen 127.0.0.1` with EPERM. Three suites failed or cascaded from missing consent state. Same unchanged baseline passed all 360 regular tests with loopback access; no product patch warranted. Run network-facing fixture tests in an environment permitting local sockets. |
| ENV-02 · open, infrastructure unavailable | Docker CLI exists; daemon socket `/Users/KaranMansuria/.docker/run/docker.sock` absent. Ten Redis/MongoDB tests skipped locally. Start Docker and run the isolated compose/test commands in [testing.md](testing.md); record fresh results before asserting persistence acceptance. |
| ACC-01 · pending human/live acceptance | No real Google test-account demonstration, human PR sign-off, remote CI outcome or quiz-answer review claimed. Perform separately with explicit local playlist approval. |
| ACC-02 · broader SRS follow-up | Literal Nock interception/global external-network blocking, scheduled live checks, older brain-ingest/research-note gaps and quantitative coverage/performance evidence are not completed by this focused screenshot work. See [matrix](traceability.md) for exact partial claims. |

No newly reproduced runtime bug was found by the added cases. Coverage gaps, documentation defects, injected mutation failures and unavailable infrastructure are deliberately distinguished from product bugs.
