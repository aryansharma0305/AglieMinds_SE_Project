# Architecture Decision Records

Each record explains one major choice: why it came up, what we chose, what we rejected and what it costs us.
Every ADR cites at least one note from [`brain/`](../../brain/index.md) (SB-3, SDLC-03). `npm run check:brain` checks this.

| ADR | Decision | Main requirements |
| --- | --- | --- |
| [0001](0001-typescript-modular-monolith.md) | One TypeScript MCP server built from modules | DC-04, DC-05 |
| [0002](0002-tfidf-python-worker.md) | TF-IDF and cosine similarity in a private Python process | DC-02 |
| [0003](0003-provider-interfaces-and-fixtures.md) | Every outside system sits behind an interface with an offline version | DC-01, DC-04 |
| [0004](0004-local-page-playlist-approval.md) | Playlist approval happens on a local web page, never through MCP | FR-5, NFR-SAF-01 |
| [0005](0005-redis-mongodb-quota.md) | Quota counted in Redis and journalled in MongoDB | FR-8, DC-03 |
| [0006](0006-oauth-pkce-and-keychain.md) | Desktop OAuth with PKCE, refresh token in the OS keychain | FR-6, NFR-SEC-01 |
| [0007](0007-in-memory-workflow-state.md) | Proposals, operations, quizzes and snapshots stay in memory for now (superseded by 0009) | FR-5, NFR-REL-01 |
| [0008](0008-single-image-host-network.md) | One container image on the host network | DC-06 |
| [0009](0009-durable-playlist-records.md) | Playlist records in MongoDB, with explicit recovery after a restart | FR-5, NFR-REL-01, NFR-REL-02 |

The system design and UML are in the [design document](../Agile_Minds_Design_Document.pdf).

**Adding one:** copy [template.md](template.md), use the next number, and open a PR. The `brain-query` skill can draft it.
Do not rewrite an accepted ADR when a decision changes. Write a new one and set the old status to `Superseded by ADR-NNNN`.
