# Stage 1 plan

So this is the first plan for our project after we discussed in class. Right now we are only discussing the overall design, coding of other FRs will start in stage 2. Please read this once and comment in the group if something is not okay.

**What we are building:** one Node + TypeScript MCP server (modular monolith, not microservices) which talks to YouTube Data API v3 only. A python child process does the TF-IDF + cosine scoring. MongoDB for saving things permanently (accounts, proposals, quiz etc) and Redis for cache and quota. For login and playlist approval we will open a small local web page in browser, the AI client should never be able to approve anything itself.

I (Aryan) have already made FR-1 (similar videos) on branch `feature/mcp-similarity-search`. It is working on fixtures with the python worker, so the same pattern can be copied: zod schema in `src/mcp`, logic in `src/services`, youtube calls only through `src/providers`. Services should never call youtube or mongo directly, pass the interface in constructor like `DiscoveryService` does. This is important otherwise testing without live account will be very difficult (DC-04).

**Who is doing what** (we decided like this, can change if someone is overloaded):

|       | FRs                           | Skills                          | Other                                |
| ----- | ----------------------------- | ------------------------------- | ------------------------------------ |
| Aryan | FR-1, FR-2, FR-7, FR-9, FR-10 | local-check, brain-query        | python worker, AGENTS.md, CI setup   |
| Jos   | FR-3, FR-4, FR-6, FR-11       | brain-ingest                    | OAuth, mongo, secret scan in CI      |
| Karan | FR-5, FR-8                    | video-to-playlist, brain-refine | quota + redis, docker, approval page |

Karan has less FRs because FR-5 and FR-8 are the toughest ones honestly.

**Things we must agree before starting parallel work** (otherwise merge conflicts and rework):
- result format for every tool: schema_version, request_id, status, data, warnings, coverage, quota (IF-06). I will update `core/result.ts` for this.
- error codes list. Everyone adds their own codes in `core/errors.ts`, I will add retryable flag (IF-08).
- I will split `mcp/server.ts` so each person has own file `mcp/tools/<area>.ts`, less conflicts.
- Karan gives a dummy `QuotaGate` first so me and Jos can call it from day one.
- Jos gives a dummy `AccountContext` (always "not connected") and the mongo repo style, every query filtered by channel id.

**Stage 1 todo**
- [x] SRS
- [x] obsidian vault with PARA, index, log
- [ ] AGENTS.md + CI skeleton (me), secret scan (Jos), docker build (Karan)
- [ ] brain-ingest skill (Jos) and atleast 10 research notes, minimum 3-4 each
- [ ] ADR drafts in `docs/adr/`, each one should cite a research note
- [ ] stage 1 review note in the end

Each one of us has written our own note: [[aryan-sharma]], [[jos-samuel]], [[karan-mansuria]]. Every change to code or brain goes through PR with one review from other person, dont push to main directly.

Doubt: SDLC doc says the vault folder should be `brain/`, ours is `SecondBrain/`. We should rename before CI checks are added.
