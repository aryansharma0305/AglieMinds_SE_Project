# ADR-0008: One container image on the host network

- **Status:** Accepted and implemented
- **Decided:** Docker work, PR #12 (2026-11-30). **Recorded:** 2026-12-03
- **Requirements:** DC-06, NFR-PORT-01

## Context

The app needs Node, Python, Redis and MongoDB. In live mode the server accepts only loopback connections, and Google sends the user's browser back to `127.0.0.1` after login. Inside a normal container network, `127.0.0.1` is the container and not the user's machine.

## Decision

Build one image with Node and the Python worker, running as a non-root user. `compose.yaml` adds Redis and MongoDB, published only on `127.0.0.1`. The app container uses `network_mode: host` with fixed ports 4000 (MCP) and 4001 (consent and approval pages). It does not open a browser. Tools return the link.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Bridge network with published ports | The server would have to listen on all interfaces inside the container, which live mode refuses on purpose |
| Separate Node and Python containers | Scoring would need a network port, against [ADR-0002](0002-tfidf-python-worker.md) |
| Only the databases in Docker | Still supported for development through `compose.quota.yml`, but each user must then install Node and Python |

## Consequences

- **Good:** one command starts the whole stack, and the loopback-only rule stays.
- **Bad:** this setup is written for Linux. Other platforms are not verified.
- **Bad:** with no keychain in the container, login lasts until it restarts.
- **Bad:** clients must use HTTP. For stdio, run Node directly. The host launcher in DC-06 is not built.

## Brain notes

- [rough-architecture](../../brain/archive/stage-0/rough-architecture.md): the first question about Docker and Google login
- [karan-mansuria](../../brain/projects/stage-1/karan-mansuria.md): the first Docker plan
