# ADR-0007: Proposals, operations, quizzes and snapshots stay in memory for now

- **Status:** Accepted and implemented
- **Decided:** Stages 4 to 11 (November 2026). **Recorded:** 2026-12-03
- **Requirements:** FR-4, FR-5.8, FR-5.11, FR-11, NFR-REL-01, NFR-REL-02, NFR-SEC-02

## Context

The SRS expects these records in MongoDB. MongoDB was not set up when FR-5 was built, and when it arrived with FR-8 it was used only for quota. Most of these records are short-lived: 10 minutes for proposals, 15 for snapshots and 30 for quiz material.

## Decision

Keep them in process memory. Playlist records sit in one class, `PlaylistStore`, whose lookups are scoped by channel ID. Disconnect hooks delete everything the account owns. Only quota data is durable. **This knowingly does not meet NFR-REL-01 and NFR-REL-02 for playlist operations.**

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| MongoDB from the start | Would have blocked FR-5 on database setup. It is still the target for operations |
| SQLite | Simple, but a third storage system beside Redis and MongoDB |

## Consequences

- **Good:** private previews and quiz text are never written to disk, and expiry is simple.
- **Good:** the features can be tested without a database.
- **Bad:** a restart during a playlist creation loses the operation record. The server cannot resume it, and the user must check the playlist on YouTube.
- **Bad:** only one server process can serve a given approval.
- **Revisit** before any release that claims recovery after restart. Playlist operations should move first.

## Brain notes

- [stage-5-6-plan](../../brain/projects/stage-5-6/stage-5-6-plan.md): "first in memory, swap to mongo later"
- [fr11-review](../../brain/projects/stage-11/fr11-review.md): quiz material lifetime and ownership
- [fr4-review](../../brain/projects/stage-4/fr4-review.md): snapshot lifetime
