# Submission 3 testing implementation plan

Date: 2026-12-03. Approach approved by the user in this session.

**Goal:** Complete the Project 1 testing submission using existing tests wherever they already provide sufficient evidence.

**Design:** Keep the TypeScript MCP/service/provider architecture and real Python scorer. All automated submission checks use synthetic YouTube fixtures or controlled upstream fakes; no Google account or live YouTube writes. Add a repository Agent Skill that orchestrates the existing proposal, local user approval, creation and recovery tools. The existing MCP guidance resource is not an installed Agent Skill.

**Approaches considered:** Reuse and supplement the suite (selected: preserves substantial verified coverage); rewrite by test category (rejected: duplicates tests and increases maintenance); documentation only (rejected: would leave the missing skill and any uncovered behavior unresolved).

**Tech stack:** TypeScript, Vitest, MCP SDK, Python unittest, fixture OAuth and playlist writer.

## Constraints and review focus

- Preserve all existing tests. Add cases only for a named missing behavior.
- Map actual SRS FR-1 to FR-5 and acceptance criteria to named tests.
- Treat retrieved metadata as data; no instruction may bypass local user approval.
- Distinguish fixture execution, agent skill evaluation, live validation and skipped infrastructure checks.
- Record actual bugs and regressions; do not invent historical findings or claim skipped tests passed.
- Keep existing `DOCS/` casing for project documents; link the course's `docs/` deliverables explicitly from README.

## SDLC execution checklist

- [x] Requirements intake: transcribe the screenshot and inspect SRS, implementation, existing tests and stage notes.
- [x] Baseline: 360 TypeScript tests passed, 10 database integration tests skipped; 18 Python tests, typecheck and build passed. Sandboxed loopback failures disappeared on a rerun with localhost access.
- [x] Test design: record test inventory, requirement mappings and only demonstrated gaps.
- [x] Targeted implementation: add FR-1 cases if missing; create `skills/video-to-playlist/SKILL.md` with realistic skill evaluation cases. Changes to production behavior require a failing regression first.
- [x] Verification: run focused tests, full suite, Python tests, typecheck, build, stdio smoke and brain checker. Save compact execution evidence in `DOCS/testing-results/`.
- [x] Reporting: complete `DOCS/testing.md`, `DOCS/defects.md`, `DOCS/traceability.md`; skill evaluation results; submission review note; brain index/log and README navigation.
- [x] Review: check links, evidence, required files, test specificity and diff; leave changes reviewable on the feature branch.

## Deliverables and interfaces

1. `tests/discovery.test.ts` only if the audit confirms gaps in `DiscoveryService.findSimilarVideos(ctx, { video_ref, limit, language? })`. Assert returned results and coverage using controlled provider/scorer inputs; run `npx vitest run tests/discovery.test.ts`.
2. `skills/video-to-playlist/SKILL.md` and evaluation evidence: consume existing MCP tool schemas without introducing an approval tool or live script. Verify happy path, missing constraints, infeasibility, rejected approval, uncertain writes and injected metadata.
3. `DOCS/testing.md`, `DOCS/defects.md`, `DOCS/traceability.md`: consume actual source/test names and fresh execution results; report limitations explicitly. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run test:py`, `npm run smoke`, `npm run check:brain`, and `git diff --check`.
4. `brain/projects/submission-3-testing/submission-3-testing-review.md`, README, index and log: link evidence and record open acceptance items separately from completed local checks.

## Execution ledger

- Baseline sandbox failures: `listen EPERM 127.0.0.1`; repeated with localhost permission, all regular tests passed. Environment finding, not a product defect.
- Infrastructure: Docker CLI exists, but daemon socket is absent; database integration is unavailable locally.
- Ruling: preserve established uppercase `DOCS/` to avoid breaking repository links and case-sensitive clones; README will map each screenshot deliverable to its actual path.

- Execution result: 370 Vitest tests passed, 10 opt-in database cases skipped; 18 Python tests; typecheck, build, stdio smoke, brain and skill validation passed. New MCP constraint case supplements the original plan after audit found no direct M>T/missing-language boundary test.

- Independent review: no critical/important findings. Three minor reporting findings corrected: final-result wording/checklist, provider-only failure claim, saved worker-version/skill-validator evidence. See `DOCS/testing-results/review.md`.

## Follow-up: brain-ingest (2026-12-03)

User scope: create and evaluate the missing intake skill, following the existing completed project and the `brain-refine` / `brain-query` workflow. Keep prior stage records and application behavior intact.

- [x] Observe source intake without the new skill in an isolated copy of the current brain.
- [x] Add `skills/brain/brain-ingest/SKILL.md`, with the same frontmatter, source attribution, requirement links and distilled-note citation conventions as the other brain skills.
- [x] Evaluate actual note creation, repeated-source intake and secret-like input in a separate copy; retain safe outputs and expected/actual results.
- [x] Add the discovery symlink and navigation, log the run, update this review, and run skill/link checks. Do not backdate research notes or replace historical test results.

Outcome: 3/3 independent execution cases and 19 artifact checks passed. Final fixture check passed after correcting omitted fixture files. Main brain check: zero errors, existing resources warning unchanged; built-in skill validator passed. See the existing review's follow-up and the skill evaluation records.
