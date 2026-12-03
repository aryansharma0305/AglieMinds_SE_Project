# ADR-0003: Every outside system sits behind an interface with an offline version

- **Status:** Accepted and implemented
- **Decided:** Stage 0 and 1 (November 2026). **Recorded:** 2026-12-03
- **Requirements:** DC-01, DC-04, TQ-5

## Context

The daily YouTube quota is small, playlist tests would change a real account, and CI has no Google login. The project may only use the official YouTube Data API.

## Decision

Put YouTube reads, playlist writes, OAuth, credentials, quota storage and scoring behind interfaces. `YOUTUBE_PROVIDER=fixture` selects synthetic data, a fake Google that still checks PKCE, a fake playlist writer and an in-memory quota counter. `live` selects the real ones. Only `src/index.ts` makes this choice.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Mocks written in each test | Every test would describe Google again, and the whole server could not be run or demonstrated offline |
| Recorded real responses | Could contain real personal data, and gets old |
| A test Google account in CI | Uses shared quota, needs secrets in CI and breaks for reasons outside a change |

## Consequences

- **Good:** login, approval and creation run end to end in tests, smoke and CI with no network and no quota.
- **Good:** a new member can run everything without keys.
- **Bad:** fixtures only prove what we thought to put in them. They do not replace a check against a real account, which is still pending.
- **Bad:** every new provider method needs a fixture version too.

## Brain notes

- [testing-and-verification](../../brain/areas/testing-and-verification.md): what runs offline and what does not
- [stage-1-plan](../../brain/projects/stage-1/stage-1-plan.md): the rule as the team first agreed it
