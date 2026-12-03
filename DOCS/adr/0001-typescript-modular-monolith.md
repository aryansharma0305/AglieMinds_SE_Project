# ADR-0001: One TypeScript MCP server built from modules

- **Status:** Accepted and implemented
- **Decided:** Stage 0 and 1 (November 2026). **Recorded:** 2026-12-03
- **Requirements:** DC-04, DC-05, NFR-MNT-01

## Context

Three people have to build, test and demo eleven features that all go through the same tool contracts, quota and login. Scoring wants scikit-learn, which is Python. The official MCP SDK the team found best documented is TypeScript.

## Decision

Build one deployable Node + TypeScript server on the official MCP SDK. Split it inside into `src/mcp` (contracts), `src/services` (business rules, one per feature group) and adapters (all I/O). Services receive interfaces through their constructors, and `src/index.ts` is the only place that wires them. Python is used only for scoring ([ADR-0002](0002-tfidf-python-worker.md)).

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Python server with FastMCP | scikit-learn would be in the same process, but the team found more examples and reference material for the TypeScript SDK |
| Microservices | More to deploy, secure and test than three people can carry, with no scaling need |

## Consequences

- **Good:** one thing to start, test and package. Zod schemas give both types and the published tool schema.
- **Good:** each member could work in their own service and tool file.
- **Bad:** two runtimes. Every machine and CI job needs Node and a Python virtual environment.
- **Bad:** the module boundaries are kept by review only, since nothing in the build enforces them.

## Brain notes

- [tech-stack](../../brain/archive/stage-0/tech-stack.md): the original language discussion
- [rough-architecture](../../brain/archive/stage-0/rough-architecture.md): the original "no microservices" discussion
