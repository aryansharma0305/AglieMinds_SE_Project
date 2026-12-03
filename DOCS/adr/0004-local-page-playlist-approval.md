# ADR-0004: Playlist approval happens on a local web page, never through MCP

- **Status:** Accepted and implemented
- **Decided:** Stage 5-6 (2026-11-29). **Recorded:** 2026-12-03
- **Requirements:** FR-5.6, FR-5.7, FR-5.8, FR-5.9, FR-5.11, NFR-SAF-01, NFR-SEC-04, BR-01

## Context

Creating a playlist is the only thing the server changes on a user's YouTube account. The caller is an AI model, and it also reads video titles and descriptions written by strangers. The model can be wrong or be steered by that text.

## Decision

Approval is a server-side record that only changes when the user submits a form on a loopback page. The POST must carry the CSRF token and pass `Origin` and `Host` checks. The approval is bound to the account, revision, privacy and a fingerprint of the exact preview, expires 10 minutes after the preview and works once. Everything is checked again before the first write. An idempotency key is saved before writing so a repeated call cannot create a second playlist.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| A `confirmed: true` tool argument | The model fills in tool arguments, so it could approve itself |
| Trusting "yes" in the chat | The server cannot see the chat or tell who wrote it |
| A code the user copies into the chat | The secret would pass through the model, and it is easy to approve without reading the preview |

## Consequences

- **Good:** no tool or argument can approve, even if video metadata tells the model to.
- **Good:** the user sees the exact list, total time and privacy before anything is written.
- **Bad:** the user has to leave the chat and open a browser on the same machine as the server.
- **Bad:** the server has to run a second small web server and keep it safe.
- Any change to the preview needs a new approval. This is intended.

## Brain notes

- [fr5-playlist-thoughts](../../brain/projects/stage-5-6/fr5-playlist-thoughts.md): the thinking before the code
- [fr5-fr6-review](../../brain/projects/stage-5-6/fr5-fr6-review.md): what was tested and fixed
