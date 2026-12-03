# ADR-0006: Desktop OAuth with PKCE, refresh token in the OS keychain

- **Status:** Accepted and implemented
- **Decided:** Stage 5-6 (2026-11-29). **Recorded:** 2026-12-03
- **Requirements:** FR-6.1 to FR-6.5, NFR-SEC-01

## Context

Three features need the user's YouTube account. The server runs on the user's own machine, so it has no public address for a redirect and no safe way to hide an application secret. A refresh token works like a password.

## Decision

Use the OAuth authorisation code flow with PKCE, a one-time `state` that lasts 5 minutes, and a redirect to a loopback address. Ask for `youtube.readonly` in read mode and `youtube.force-ssl` only in curate mode. Keep the refresh token in the OS keychain through `secret-tool`, or only in memory when there is none. Keep the access token only in memory.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Tokens in `.env` | Easy to commit or share by mistake, and the short-lived token has to be replaced by hand |
| Tokens in MongoDB | A copy of the database would be a copy of the account access (NFR-SEC-01) |
| Always ask for full access | Reading features do not need write permission |

## Consequences

- **Good:** no token is written to the repository, logs or database.
- **Good:** disconnect revokes at Google and clears every account-owned record.
- **Bad:** the keychain works only on Linux with `secret-tool`. Elsewhere, and in Docker, the login is lost on restart. The status tool tells the user.
- `YOUTUBE_ACCESS_TOKEN` still exists as a developer fallback for reads and should be removed later.

## Brain notes

- [fr6-login-thoughts](../../brain/projects/stage-5-6/fr6-login-thoughts.md): the thinking before the code
- [fr5-fr6-review](../../brain/projects/stage-5-6/fr5-fr6-review.md): the security follow-up
