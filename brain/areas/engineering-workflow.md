---
id: engineering-workflow
title: How we work day to day
author: Aryan Sharma (AI-assisted)
date: 2026-12-03
tags: [process, github, brain]
requirements: [SDLC-01, SDLC-02, SDLC-04, SDLC-08, BR-08]
sources: ["[[stage-1-plan]]", "[[our-approach]]", "[[log]]", "[[submission-3-testing-review]]", ".github/workflows/ci.yml"]
status: draft
---
# How we work day to day

**Summary:** One feature branch per stage, plan note first, code next, review note last, then a PR reviewed by another member.

## One stage
1. Write `stage-N-plan` in `projects/stage-N/` before changing code.
2. Work on `feature/<frN>-<name>`.
3. Write the `frN-review` note with the real test counts, what failed and what is still pending.
4. Add a row to [[log]] and a link in [[index]].
5. Open a PR to `main`. Another member reviews it. Nobody pushes to `main` directly. Brain changes go through PRs too.

## Where notes go (PARA)
| Folder | What goes there |
| --- | --- |
| `inbox/` | New material, not sorted yet |
| `projects/` | Work with an end: stage plans and reviews, until everything pending in them is closed |
| `areas/` | Things we keep doing: this note, [[testing-and-verification]] |
| `resources/` | Reference knowledge we reuse and cite. Empty right now |
| `archive/` | Finished or replaced notes. We move notes here, we do not delete them |

"Stage" has two meanings. Our folders `stage-1` to `stage-11` follow the FR numbers. The course also has four submission stages (requirements, design, testing, review), and notes for those go in `projects/submission-N-*`.

## Decisions
Major choices are recorded in [DOCS/adr](../../DOCS/adr/README.md). The course text says `docs/adr/`, and we keep all documents in `DOCS/`.

## Skills
`brain-ingest` captures new source material as a sourced inbox draft, detects repeated sources and removes secrets before saving. It links the existing plans, reviews and decisions. `brain-refine` then sorts and repairs the vault; `brain-query` answers from it and drafts ADRs. `local-check` checks that the project works on a machine. The intake skill and evaluations were added as a [[submission-3-testing-review]] follow-up, without rewriting the earlier feature-stage records.

## Open questions
- The original Stage 1 checklist remains in [[stage-1-plan]] as a historical record. Adding `brain-ingest` later does not backdate research or change earlier review results.
- CI now runs `npm run check:brain` for skill structure and brain/ADR links. Submission 3 adds the video-to-playlist skill with separate decision evaluations; agent behavior still needs evaluation beyond structural CI checks ([[submission-3-testing-review]]).
- SDLC-04 asks for an Issue per change. Our PRs have no linked Issues so far.
