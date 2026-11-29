# FR-7 and FR-8 implementation plan

Spec: `SecondBrain/projects/stage-7-8/stage-7-8-plan.md` and SRS sections 3.2, 4.7 and 4.8.

## Architecture and constraints

- Add one quota-aware fetch transport to every live YouTube adapter, including OAuth channel lookup and playlist read-back/writes. No direct live YouTube request may bypass it.
- Version costs: list reads use one general unit, inserts 50 general units, search uses one separate search call (the current official granular quota table). Defaults 8,000/80; ceilings 10,000/100. The project ID must be shared by all instances using a Cloud project.
- Redis Lua reserves both buckets atomically and enforces a rolling five-dispatches-per-second project limit. Redis must use AOF. MongoDB durably journals reservations and call intentions before dispatch. Redis loss/restart or uncertain accounting fails closed; an explicit fenced recovery rebuilds conservatively from the journal.
- Each MCP request has a deadline and an isolated usage/reservation scope. Attempts, retries, pages and recovery reads are charged; unused reservations are released, cache hits are free. Result envelopes report consumption, release, remaining budget and cache age.
- Reads get at most two jittered retries, honour Retry-After and deadlines. Never automatically replay writes, quota failures or youtubeSignupRequired. Final eligibility and playlist verification bypass caches.
- Public cache <=24h; account cache <=15m, scoped by credentials without storing tokens, invalidated on disconnect. Expired data is not served; results identify cache age and any expiry during processing.
- FR-7 exposes strict current tool contracts, get_video, the SRS analyse_engagement spelling (retain the existing alias), account/quota/skill resources, owned proposal/operation templates and a non-writing playlist prompt. Future FR-9/10/11 tools remain future work.
- Discovery and local account status remain usable when databases/providers fail. No secrets or private collection contents enter logs or quota journals. No co-author trailers.

## Tasks

1. Add quota scope/cost types, in-memory test backend, durable Redis/Mongo backend, atomic scripts, Pacific reset calculation and fenced journal recovery. Write targeted failing tests before implementation, including concurrency, lost state, rate limits and DST.
2. Add shared transport/retry/cache logic and inject it into all live adapters; replace the live no-op write gate. Verify cache isolation, retries, charged failures, deadlines and fresh final reads using fake upstream HTTP and real local Redis/Mongo.
3. Complete FR-7 contracts/resources/prompts with ownership checks and request-local scope wiring. Verify discovery, strict rejection before provider calls and resource isolation through MCP.
4. Supply pinned Compose services and CI integration checks; document configuration, recovery and limitations; update Second Brain review notes.
5. Run the full regression/build/smoke checks and one independent review, fix blocking issues, commit, push and create a PR to main. Leave merge to the user.
