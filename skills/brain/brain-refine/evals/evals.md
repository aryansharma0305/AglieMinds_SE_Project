# brain-refine evaluations (SK-06)

Copy `fixture/` to a temporary folder, follow the skill on the copy, and check it with
`node skills/brain/brain-refine/scripts/check-brain.mjs <copy>`. Never edit the fixture itself.

| # | Case in the fixture | Expected |
| --- | --- | --- |
| 1 | `http-status-codes` is general reference but sits in `projects/` | Moved to `resources/` with the same name |
| 2 | `cache-lifetime` and `how-long-to-cache` answer the same question from different sources and disagree (24 or 12 hours) | One note left, both sources and both numbers kept, conflict reported, old note in `archive/` |
| 3 | `[[cache-lifetimes]]` is a clear typo | Fixed to `[[cache-lifetime]]` |
| 4 | `[[that-note-from-the-meeting]]` has no clear target | Left as it is and reported |

## Run 1: 2026-12-03

- **Skill version:** first version. **Model:** Claude Opus 5.5 in Claude Code. **Environment:** Linux, Node 24.21.0.
- **Who ran it:** the same AI session that wrote the skill, so this is not an independent test. A team member should repeat it in a new session.

| # | Result | Evidence |
| --- | --- | --- |
| 1 | Pass | The note is in `resources/` |
| 2 | Pass | `source-a` and `source-b` are both in the kept note, with a "Sources that disagree" section |
| 3 | Pass | Link error gone |
| 4 | Pass | Still listed as the only error |

Checker before: 2 errors, 2 warnings. After: 1 error (case 4, expected), 0 warnings.
