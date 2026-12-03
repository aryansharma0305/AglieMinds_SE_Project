# ADR-0009: Playlist records in MongoDB, with explicit recovery after a restart

- **Status:** Accepted and implemented
- **Decided:** 2026-12-03. **Recorded:** 2026-12-03
- **Requirements:** FR-5.8, FR-5.11, FR-6.5, NFR-REL-01, NFR-REL-02, NFR-SEC-01, NFR-SEC-02, NFR-SEC-05

## Context

[ADR-0007](0007-in-memory-workflow-state.md) kept proposals, approvals and operations in memory. A restart during a creation lost the operation, so the same creation key could make a second playlist. Live mode already needs MongoDB for quota. YouTube has no idempotency key for `playlists.insert` or `playlistItems.insert`, so a lost response cannot be retried safely.

## Decision

- `PlaylistStore` is an interface. `src/index.ts` uses `MongoPlaylistStore` in live mode and `MemoryPlaylistStore` in fixture mode.
- Every change is one atomic update of one document, so a standalone MongoDB is enough. A unique index on channel ID and creation key allows one operation per key. An approval goes from approved to used once.
- The operation is saved before and after each YouTube write, with the write in progress (`pending_write`). Each save checks a version number, and a 60-second lease shows that the writer is alive.
- When the lease of an unfinished operation has passed, it becomes `failed`, `partial` or `uncertain`. The server never continues it by itself. Recovery reads the playlist first and needs a new approval.
- Page and CSRF tokens are stored as SHA-256 hashes. Operations are kept for 7 days, our choice because the SRS does not give a number. Previews and approvals still expire after 10 minutes.
- Quiz material and engagement snapshots stay in memory, as ADR-0007 decided. They are short-lived and private.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Multi-document transactions | Need a MongoDB replica set. Ordered single-document updates are enough here |
| Continue automatically after a restart | Could repeat a write whose result is unknown, and would write without the user present |
| Redis | Holds quota and cache data. A document store with expiry and unique indexes fits these records better |
| Fall back to memory when MongoDB is down | Would silently lose the guarantees. The tools fail with `SERVICE_UNAVAILABLE` instead |

## Consequences

- **Good:** repeating a creation key after a restart returns the same operation, also with several server processes.
- **Good:** the same recovery tests run against memory and against real MongoDB.
- **Bad:** previews and operations of the last 7 days are now on disk in the local MongoDB volume.
- **Bad:** after a crash, the user may wait up to 60 seconds before the outcome is shown.
- **Bad:** if the response to creating the playlist itself is lost, the user must look on YouTube. We cannot find that playlist safely by its title.

## Brain notes

- [stage-5-6-plan](../../brain/projects/stage-5-6/stage-5-6-plan.md): "first in memory, swap to mongo later"
- [nfr-fixes-review](../../brain/projects/nfr-fixes/nfr-fixes-review.md): what changed and what is still to be run
