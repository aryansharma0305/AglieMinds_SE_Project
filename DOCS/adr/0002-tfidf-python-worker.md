# ADR-0002: TF-IDF and cosine similarity in a private Python process

- **Status:** Accepted and implemented
- **Decided:** Stage 0, confirmed again for FR-2, FR-9 and FR-10 (November 2026). **Recorded:** 2026-12-03
- **Requirements:** DC-02, FR-1, FR-2, FR-3, FR-9, FR-10, NFR-COR-01

## Context

Five features rank or compare videos and channels by their metadata. The same input must give the same result (NFR-COR-01), results must be explainable to a learner, and tests must run offline.

## Decision

Score with scikit-learn TF-IDF and cosine similarity in `worker/scorer.py`. Node starts it once as a child process and exchanges newline-delimited JSON over stdin/stdout. The worker reports its preprocessing and scoring versions. Services sort by score descending, then ID ascending.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Embeddings or an LLM API | Cost per call, results that can change between runs, and harder to test offline |
| TF-IDF written in TypeScript | A second scoring implementation to maintain beside a mature library |
| Python as an HTTP service | Needs a port, authentication and separate deployment for something only this server uses |

## Consequences

- **Good:** free, repeatable, and every score comes with the matched words.
- **Good:** no open port. The worker is started again on the next call if it exits.
- **Bad:** it only sees shared words. Synonyms do not match, and a score says nothing about teaching quality, so results say so.
- **Bad:** preprocessing keeps English/ASCII words only. Titles in other scripts can be unscorable.
- Changing preprocessing or scoring means bumping the version string in the worker.

## Brain notes

- [stage-9-plan](../../brain/projects/stage-9/stage-9-plan.md): why there is no second scorer in TypeScript
- [tech-stack](../../brain/archive/stage-0/tech-stack.md): why not embeddings or an LLM API
- [fr9-review](../../brain/projects/stage-9/fr9-review.md): the English/ASCII limit
