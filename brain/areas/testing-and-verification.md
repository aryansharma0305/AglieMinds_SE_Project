---
id: testing-and-verification
title: How we check that the project works
author: Aryan Sharma (AI-assisted)
date: 2026-12-03
tags: [testing, fixtures, ci, local-check]
requirements: [DC-04, SK-09, SK-10, TQ-1, TQ-5, TQ-7]
sources: ["[[tech-stack]]", "[[stage-1-plan]]", "[[fr5-fr6-review]]", "[[fr7-fr8-review]]", "[[fr10-review]]", "[[fr11-review]]", "[[submission-3-testing-review]]", "package.json", "scripts/smoke.ts", ".github/workflows/ci.yml"]
status: draft
---
# How we check that the project works

**Summary:** Everything, including Google login and playlist creation, runs offline on fixtures. Live checks are separate and are reported separately.

## Fixture mode
`YOUTUBE_PROVIDER=fixture` swaps in synthetic YouTube data, a fake Google that still checks PKCE, a fake playlist writer and an in-memory quota counter. The services, the MCP layer and the Python worker are the real ones. So tests cost zero quota and need no account ([[tech-stack]], [[fr5-fr6-review]]).

A developer's `.env` can say `live`. Any check that should be offline must set `YOUTUBE_PROVIDER=fixture` itself and not trust `.env`.

## The checks
| Check | Command | Notes |
| --- | --- | --- |
| Types and build | `npm run typecheck`, `npm run build` | There is no separate linter |
| TypeScript tests | `npm test` | Starts the real Python worker, so `.venv` must exist |
| Python tests | `npm run test:py` | |
| End to end over stdio | `npm run smoke` | Login, approval, create, quiz |
| Real Redis and MongoDB | `npm run test:quota:integration` | Needs containers. Skipped in `npm test` |
| One machine, step by step | `local-check` skill | Build, test, start, `get_video`, stop |

## What we learned
- Write the negative tests first for anything that writes. In FR-5 no, expired or forged approval must give zero YouTube writes ([[fr5-playlist-thoughts]]).
- A passing suite can hide a weak test. In FR-11 the excerpt check was broken on purpose to see that a test fails ([[fr11-review]]).
- Report skipped checks as skipped. The container tests were skipped on machines without Docker and the review notes say so ([[fr9-review]], [[fr10-review]]).

## Open questions

Submission 3 consolidates the test plan, execution evidence, defect regressions and skill evaluations in [DOCS/testing.md](../../DOCS/testing.md), with a review in [[submission-3-testing-review]]. It preserves existing tests and adds only audited gaps. Skill tabletop decisions are distinct from automated server execution.
- No review note records a check against a real Google account yet ([[fr7-fr8-review]]).
- The answers in the TQ-9 quiz fixture still need a human review ([[fr11-review]]).
