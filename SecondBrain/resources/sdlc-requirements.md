
# SDLC and Workflow — distilled requirements

A condensed version of `SDLC_and_Workflow.pdf`. How we apply it day to day is in [[engineering-workflow]].

## Second Brain (SB)
- **PARA** layout: `inbox/`, `projects/`, `areas/`, `resources/`, `archive/`, plus `index.md` (the entry point) and `log.md` (every run). See [[index]] and [[log]].
- Three brain skills: **brain-ingest** adds material, **brain-refine** sorts it into PARA, merges and fixes links, and **brain-query** answers questions and drafts the SRS and ADRs.
- SB-1 wikilinks plus requirement, Issue and PR links · SB-2 a review note at the end of each stage · SB-3 every ADR and skill cites at least one distilled note · SB-4 `AGENTS.md` at the repository root · SB-5 brain changes go through PRs · **SB-6 every member authors notes, visibly in commit history.**

## Software engineering (SE)
SE-1 SRS (FR, NFR, SK) · SE-2 architecture with UML/ER · SE-3 ADRs in `docs/adr/` · SE-4 development plan and task breakdown · SE-5 traceability from requirement to Issue, PR, test, skill and brain note · SE-6 external dependencies behind a provider interface · SE-7 user and developer API docs.

## Common skill
- **local-check**: build, run the tests, start the server, call one read-only endpoint, then report pass or fail for each step.

## GitHub
- Incremental commits from **every** member, a documented branching strategy, Issues for all work, PRs with at least one review, release tags and a changelog.
- CI on every PR: build, lint, tests, secret scanning, SKILL.md validation and brain-note validation (schema and broken links).

## Testing
TQ-7 skill evaluations before each stage submission · TQ-8 a regression test for every significant defect.

## Stage deliverables
| Stage | Deliverables |
|---|---|
| **1 Requirements** | SRS · Obsidian vault (PARA, index, log) · **at least 10 research notes via brain-ingest** · AGENTS.md · repository and CI skeleton |
| 2 Design | Architecture and design docs with diagrams · brain-refine and brain-query · first local-check |
| 3 Testing and CI | CI plan and results · video-to-playlist skill with results · defect log and regression tests · a review note per stage |
| 4 Review | Live FR demo in a client · product skill end to end · local-check live · brain-query live · walk one requirement from note to ADR, code and test · final release tag |
