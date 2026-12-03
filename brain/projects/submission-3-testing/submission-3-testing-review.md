# Submission 3 — testing review

2026-12-03 · Karan Mansuria (AI-assisted). Course Submission 3, distinct from the existing FR-3 feature stage. Plan: [[submission-3-testing-plan]].

We audited the SRS and existing suite before adding tests. Baseline: 360 regular Vitest tests passed, ten opt-in Redis/MongoDB cases skipped; eighteen Python tests passed. Added eight focused FR-1 service tests, one MCP negative constraint case, and an extra parameter to the existing AT-05 playlist test. All original test cases remain. Production TypeScript/Python behavior is unchanged.

Deliverables: [testing plan/cases/results](../../../DOCS/testing.md), [traceability](../../../DOCS/traceability.md), [defect log](../../../DOCS/defects.md), [test inventory](../../../tests/README.md), [product skill](../../../skills/video-to-playlist/SKILL.md) and [skill evaluations](../../../skills/video-to-playlist/evals/results.md).

## Verification

Fresh authoritative outcomes are in [execution.json](../../../DOCS/testing-results/execution.json) and [Vitest file counts](../../../DOCS/testing-results/vitest-summary.json). Verified final count after the audited additions: **370 passing TypeScript tests and 10 intentional skips**, plus **18 Python tests**. Typecheck, build, stdio smoke, brain/skill structural checks and diff checks passed. Local navigation checks found zero broken links in ten submission documents. The brain checker retains one non-failing warning for the pre-existing empty/missing resources folder. The final evidence file records actual command statuses.

The new FR-1 tests detected deliberate 100→101 candidate and language-bypass mutations; source was restored and checks rerun. We did not label those injected failures as product bugs. An independent skill baseline missed required seed/discovery calls and channel reporting. The new skill passed seven supplied-response decision rubrics; those are tabletop evaluations, while actual MCP/approval/recovery enforcement is exercised by the automated server suite.

CI now invokes the existing brain/skill structural checker in the Node job. This session does not claim a new remote CI run. The current branch is `feature/submission-3-testing`; human review, merge and pushing are separate handoff actions.

## Findings and limitations

- Sandbox loopback failures disappeared on an unchanged rerun with localhost permission. No application fix was made for EPERM.
- Docker daemon is unavailable: the ten persistent-store integration tests remain skipped locally. Existing fixture/memory quota checks execute normally.
- Live Google-account demonstration, human PR review and TQ-9 human quiz-answer review remain pending. No model can substitute for the user's real local approval.
- The reports retain the repository's established uppercase `DOCS/` directory and map it explicitly to the screenshot's `docs/` deliverables.
- No new runtime defect reproduced. Artifact/coverage findings and historical fixed bugs with rerun regressions are listed separately in the defect log. Broader SRS gaps are explicit in traceability; fixture success is not full SRS acceptance.

AI assistance covered audit, test additions, skill drafting/evaluation and documentation. Independent review findings and final command outcomes are recorded before handoff. Team members should read the plan, matrices and traces and explain the work before approving a PR.

## Independent review outcome

An independent read-only reviewer inspected tests, source/schema references, reports, raw skill traces and final results: no critical or important findings. Three minor reporting inconsistencies were corrected: final-status wording/checklists, a provider-versus-worker failure claim, and explicit worker-version/validator evidence. [Review and resolutions](../../../DOCS/testing-results/review.md). Human team review remains pending.

## Follow-up: brain-ingest (2026-12-03)

Added the missing [brain-ingest skill](../../../skills/brain/brain-ingest/SKILL.md) to complete the intake → refine → query workflow. It follows the current brain schema, cites the existing distilled practices, and links new material to completed feature plans, reviews and ADRs. This is a follow-up to the testing submission, not a new implementation stage or a backdated research exercise.

An independent control placed a new source in resources and stopped on secret-like input; it already handled an unchanged duplicate correctly. With the skill, an independent agent actually performed the three cases in a copy of the current project: sourced inbox draft, duplicate reuse, and useful cleaned capture with two redactions. All three cases and 19 parent artifact checks passed. Earlier stage notes and source documents were preserved. [Inputs, outputs and results](../../../skills/brain/brain-ingest/evals/evals.md).

The first evaluation copy omitted files linked by the existing brain, causing structural failures. The copy and setup instructions were corrected; the final fixture check passed with only the expected inbox/resources warnings. The user repository check passed with zero errors and its existing resources warning. Skill validation passed. No application code, existing runtime test result, old stage authorship or historical date was changed.

Independent review found no blocking issues. One minor correction makes future evaluation runs record their actual date and writer; the tested skill content did not change.
