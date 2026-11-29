# FR-10 Topic Path Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans for inline execution.

**Goal:** Complete FR-10 connect_topics and save exact paths through existing FR-5 approval.
**Architecture:** Bounded endpoint search and strict video eligibility in TypeScript; one jointly fitted TF-IDF graph in Python; deterministic shortest path by breadth-first search. Add optional topic_path to FR-5 proposals; reuse existing approval and write guards.
**Tech Stack:** Existing TypeScript/Zod/MCP and Python/scikit-learn; no new dependencies.
**Spec:** SecondBrain/projects/stage-10/stage-10-plan.md and Agile_Minds_SRS.pdf FR-10.1–10.3, IF-05, FR-5.3.

## Global Constraints

- Topic strings: non-empty, at most 500 characters. max_steps default 5, range 1–10.
- At most 100 unique candidates, four total search pages, 50 IDs per detail batch; honour smaller configured page limit.
- Public confirmed non-live videos; positive known durations; audio language first, default language only if absent.
- Every link, including topics, needs positive repeatable TF-IDF score and terms. Fewest videos first, video-ID ties; no repeated IDs.
- NO_TOPIC_PATH includes coverage. No automatic writes, no relaxed FR-5 constraints or partial saved paths.

## Review Focus

1. The endpoints share a word but no eligible video bridges them: direct endpoint edge must not bypass the video requirement.
2. Duplicate/malformed candidates and repeated pagination: count exclusions and enforce a single global budget.
3. Invalid declared audio language must not fall back to another language when audio metadata is present.
4. Fixed path cannot be reordered, shortened or replaced to fit FR-5 limits.
5. Metadata changes, partial recovery or forged path input must not bypass fresh checks and approval.

### Task 1: Python graph and path primitives

Files: worker/scorer.py, worker/test_scorer.py, src/worker/scoringClient.ts, src/services/topicPath.ts, tests/topic-path.test.ts.
- [x] Write/run failing worker graph tests: positive edges, empty vectors, excluded direct endpoint edge, stable scores/terms.
- [x] Add TopicGraphScorer.topicGraph(topic_a,topic_b,docs), versioned joint-corpus TF-IDF edges; export pure path/evidence helpers.
- [x] Write/run shortest-path tests: max_steps, no repeated vertices, lexicographic ID ties, one-step bridge and disconnected graph.

### Task 2: Service and MCP

Files: src/services/topicPath.ts, src/mcp/tools/topicPath.ts, src/mcp/server.ts, src/index.ts, src/core/{errors,result}.ts, tests/topic-path{,-mcp,-http}.test.ts.
- [x] Write/run failing validation, bounded discovery, strict eligibility, language, safe failures, cache/quota and coverage tests.
- [x] Implement TopicPathService.connect(ctx,args), validate before reads, paginate both endpoints within one budget, fetch bounded IDs and find supported path.
- [x] Register connect_topics with a strict schema and read-only annotations in both transports.
- [x] Add safe optional AppError.coverage for NO_TOPIC_PATH and preserve the common error envelope.

### Task 3: Exact FR-5 path preview and writes

Files: src/services/{playlists,playlistStore}.ts, src/mcp/tools/accountAndPlaylists.ts, tests/topic-path-playlists.test.ts.
- [x] Write/run failing tests for fixed order, no search/replacements, total/per-video/item/language limits, forged IDs, missing approval and changed link evidence.
- [x] Add optional topic_path={topic_a,topic_b,video_ids}; revalidate all metadata and edges, bind constraints to fingerprint, preserve exact path or reject the whole preview.
- [x] Recheck full path links and topic relevance before writes and during resume; retain existing approval and write guards.

### Task 4: Verification and documentation

Files: README.md, scripts/smoke.ts, SecondBrain/projects/stage-10/fr10-review.md, SecondBrain/{index,log}.md.
- [x] Add public offline path smoke, both transport tests and README examples including the FR-5 saving handoff.
- [x] Run npm test, npm run test:py, npm run typecheck, npm run build, npm run smoke, git diff --check.
- [x] Independent final review; reproduce/fix important findings and record actual results and limitations.

## Execution record

User explicitly requested Stage 10 note followed by complete implementation. Execute inline without another approval handoff. Stage note written before product code. Feature branch is based on FR-9 because PR #9 is still open; no push/PR is requested for FR-10. Local Obsidian settings are preserved.

Final review: independent reviewer found material evidence, recovery, exact verification, worker performance, live raw-count, language/region and approval-page issues. Each was reproduced in failing tests and fixed in one regression pass. Sparse-support scoring replaced full-vocabulary per-edge Python scans. No review findings deferred.

Final verification: 335 TypeScript tests passed (nine container tests skipped), 18 Python tests passed; typecheck, build, HTTP tool/local approval page, stdio discovery and exact-path approved creation passed. Separate 100-document graph measurement: 0.369 seconds. Docker daemon unavailable; no live YouTube calls made. User's local Obsidian settings preserved; no commit, push or PR performed for FR-10.
