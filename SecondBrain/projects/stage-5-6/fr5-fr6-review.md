# Stage 5-6 - FR-5 and FR-6 review

Did both from [[stage-5-6-plan]]. Went in the same order I planned - login first, then propose, then approval page, then the actual create and resume.

**FR-6 login** - `start_authorisation` opens a small local page which explains the permission and then goes to Google. PKCE, random state (5 min, one time use), loopback callback on 127.0.0.1. read = youtube.readonly, curate = youtube.force-ssl. Refresh token goes in OS keychain through `secret-tool`, access token only in memory. My laptop doesnt have secret-tool installed so it falls back to memory only, and status tells the user that login wont survive restart. Refresh is tried once, if google says invalid_grant we clear everything and ask to login again. Disconnect revokes on google, deletes local stuff and also all proposals/approvals/operations of that account.

For fixtures I made a fake google (`FixtureOAuthClient`) which still checks PKCE, so whole login flow runs offline in tests and CI.

**FR-5 playlist** - propose -> approval page -> create, plus resume and status. Thoughts were in [[fr5-playlist-thoughts]], mostly same as planned. Approval only from the local page with POST + csrf token + origin check + host check. Every video title is escaped on the page, tested with a fake `<img onerror>` title. Before writing everything is checked again, if even one video duration changed it stops with APPROVAL_CHANGED and writes nothing. Idempotency key works, even 3 same requests at same time make only one playlist. After creating we read the playlist back and verify items, order, title and privacy.

Resume was harder than i thought. If youtube doesnt reply for one item we dont know if it got added or not. So resume first re-reads the playlist and only adds what is really missing, no duplicates.

**Checks** - 51 new tests (auth, playlists, and one full MCP + local page test). All 202 TypeScript tests, 12 python tests, typecheck, build and smoke passed. Smoke now does login, approval and create end to end over stdio.

**What did not work / found**
- empty `GOOGLE_CLIENT_ID=` from .env.example was crashing the server on startup. Fixed it and added a regression test.
- my FR-1 tool was not rejecting unknown fields, the new test caught it. Fixed now.
- one PKCE test value I took from memory was wrong, python confirmed our code was right.

**Still pending**
- not tested with a real google account yet, need a Desktop OAuth client in our cloud project
- proposals/operations are in memory, mongo later
- quota is a dummy gate till Jos does FR-8
- keychain inside docker - still need to sit with Karan

**Security follow-up (2026-11-29)** - Live MCP HTTP now requires loopback even without the legacy token. Disconnect cancels in-flight sign-in and stale credential saves. Playlist creation/resume checks the account session and consumed approval before each write, including after async token retrieval/refresh. Requests already sent to YouTube can still finish; later writes stop. Eight regression tests were added: all 210 TypeScript tests, typecheck, build and offline smoke passed. The original three review blockers were checked again and are addressed; the pending integration work above is unchanged.
