# Submission 2 - design review

Aryan Sharma (AI-assisted draft) · 2026-12-03 · needs review by Jos and Karan

This is the Stage 2 (Design) review for the course. It is not [[stage-2-plan]], which is about FR-2.

## What we have
| Asked for | Where |
| --- | --- |
| Design document with UML | [DOCS/Agile_Minds_Design_Document.pdf](../../../DOCS/Agile_Minds_Design_Document.pdf) |
| ADRs | [DOCS/adr](../../../DOCS/adr/README.md), eight records |
| brain-refine and brain-query | `skills/brain/` |
| local-check, first version | `skills/local-check/` |
| Updated vault | `brain/`, see [[index]] and [[log]] |

## What worked
- Writing a plan note before each feature paid off. Most ADR reasons were already in notes like [[fr5-playlist-thoughts]] and [[stage-9-plan]].
- Fixture mode made `local-check` possible with no keys. It passed on one Linux machine, with 360 TypeScript and 18 Python tests passing and 10 skipped.

## What did not work
- The ADRs were written after the code, so they record decisions and did not guide them.
- The vault was called `SecondBrain/` until now, although [[stage-1-plan]] said to rename it early. It also had links to notes that do not exist.
- Some code differs from the SRS. Playlist operations are only in memory, see [ADR-0007](../../../DOCS/adr/0007-in-memory-workflow-state.md).
- The first `local-check` run reported a false failure, because the script read the wrong field.

## What to change
- Write the ADR in the same PR as the decision.
- Run `npm run check:brain` in CI, so broken links are found at once.
- Each member runs `local-check` on their own machine and adds the result to its evaluations.

## Still pending
- Review of the ADRs, the skills and this note by another member.
- Skill evaluations in a new session. The first runs were done by the session that wrote the skills.
- From Stage 1: `AGENTS.md`, brain-ingest and the 10 research notes, see [[engineering-workflow]].
- A check with a real Google account.
