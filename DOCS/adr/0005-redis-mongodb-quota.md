# ADR-0005: Quota counted in Redis and journalled in MongoDB

- **Status:** Accepted and implemented
- **Decided:** Stage 7-8 (2026-11-29). **Recorded:** 2026-12-03
- **Requirements:** DC-03, FR-8.1 to FR-8.6, TQ-6, BR-05

## Context

All users share one Cloud project with a small daily allowance and a separate search limit. Several server processes can run at once. A crash or a Redis restart must not hand out quota that was already spent.

## Decision

Every live YouTube request goes through one wrapped `fetch`. A Redis Lua script reserves the general and search buckets together, and another limits dispatch to five requests a second. Reservations and planned calls are written to MongoDB before they are sent. If Redis loses its state, the day is rebuilt from that journal, and anything unresolved counts as spent. When the count cannot be trusted, calls fail with `QUOTA_UNCERTAIN`.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Counter inside the process | Lost on restart and wrong with two processes |
| Redis only | Atomic and fast, but a lost Redis would forget what was spent |
| One SQLite file | Simple, and was discussed, but processes on different machines cannot share it, and the rate limit and cache would still need a home |

## Consequences

- **Good:** parallel calls cannot overspend, and a restart never gives fresh quota.
- **Good:** the same Redis also holds the metadata cache, and cache hits are free.
- **Bad:** live mode needs two databases running. Fixture mode needs neither.
- **Bad:** recovery can waste some budget, because it assumes the worst.
- We chose being blocked over overspending.

## Brain notes

- [stage-7-8-plan](../../brain/projects/stage-7-8/stage-7-8-plan.md): the plan
- [jos-samuel](../../brain/projects/stage-1/jos-samuel.md): the restart question this answers
- [fr7-fr8-review](../../brain/projects/stage-7-8/fr7-fr8-review.md): what was built and tested
- [tech-stack](../../brain/archive/stage-0/tech-stack.md): the SQLite or MongoDB discussion
