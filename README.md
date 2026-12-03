# YouTube Video Intelligence MCP Server

An AI-powered MCP server that helps users discover, analyse, and curate educational YouTube content using the official **YouTube Data API v3**.

## Project Submission 3 (testing)

- [Testing plan, cases and execution results](DOCS/testing.md)
- [Requirements traceability](DOCS/traceability.md) and [defect/regression log](DOCS/defects.md)
- [Automated test inventory](tests/README.md)
- [Video-to-playlist Agent Skill](skills/video-to-playlist/SKILL.md) and [seven-case evaluation results](skills/video-to-playlist/evals/results.md)
- [SDLC plan](brain/projects/submission-3-testing/submission-3-testing-plan.md) and [Stage 3 review](brain/projects/submission-3-testing/submission-3-testing-review.md)

The course names its documentation directory `docs/`; this project retains its existing `DOCS/` convention. Run `YOUTUBE_PROVIDER=fixture npm test`, `npm run test:py`, `npm run smoke`, and `npm run check:brain` locally; the report records prerequisites, actual results and intentionally skipped infrastructure checks.

## Features

- **Similar Videos:** Discover videos based on content similarity.
- **Similar Channels:** Find channels with related content.
- **Personalized Recommendations:** Recommend videos using liked videos, subscriptions, and playlists.
- **Engagement Analytics:** Analyse content preferences and engagement patterns.
- **Smart Playlists:** Generate playlists based on topics, duration, language, and other constraints.
- **OAuth 2.0:** Securely connect users' YouTube accounts.

## Tech Stack

- Node.js & TypeScript
- Model Context Protocol (MCP)
- Python Service Layer
- YouTube Data API v3
- Google OAuth 2.0
- MongoDB
- Redis

## Current Status (FR-1 to FR-11)

This build implements **FR-1 Similar Videos**, **FR-2 Similar Channels**, **FR-3 Personalised Recommendations**, **FR-4 Engagement Analysis**,
**FR-5 Constraint-Based Playlist Creation**, **FR-6 Account Authorisation and Disconnection**,
**FR-7 MCP Tool Contracts**, **FR-8 Quota Management**, **FR-9 Learning Source Comparison**, **FR-10 Topic Connections** and **FR-11 Quizzes**.

| Tool | Inputs | Purpose |
|------|--------|---------|
| `get_video` | `video_ref` (ID or URL) | Normalised metadata for one accessible public video |
| `find_similar_videos` | `video_ref` (ID or URL), optional `limit` (1-25, default 10), optional `language` (e.g. `en`) | Ranked videos with similar title/tag/description metadata, with scores, matched terms and coverage |
| `find_similar_channels` | `channel_ref` (channel ID, @handle or channel URL), optional `limit` (1-25, default 10) | Ranked channels using channel title/description and a sample of recent uploads, with scores, matched terms and evidence limits |
| `recommend_videos` | Required `sources`, optional `playlist_ids`, `topic`, `language`, `limit` (1-25, default 10) | Personalised video matches from selected authorised account metadata, with equal source weight and explanations |
| `analyze_engagement` | Required `sources`, optional `playlist_ids`, two `periods`, snapshot options | Distinct channel/category counts, duration statistics, labelled trends and comparisons |
| `analyse_engagement` | Same sources and snapshot options; optional `period_a`, `period_b` together | SRS spelling of engagement analysis; existing `analyze_engagement` remains compatible |
| `connect_topics` | `topic_a`, `topic_b`; optional `language`, `max_steps` (1-10, default 5) | Suggest a short metadata-supported video path between topics |
| `compare_learning_sources` | `source_a`, `source_b`: each has `kind` (`video`/`playlist`) and `ref` (ID or YouTube URL) | Compare public videos/playlists, totals, shared IDs and metadata topics |
| `get_account_status` | none | Connection, channel, read/curate access and whether playlist creation is possible |
| `start_authorisation` | `access_mode`: `read` or `curate` | Opens the local consent page, then Google sign-in (PKCE, loopback callback) |
| `disconnect_account` | none | Revokes Google access, deletes local credentials and account records, invalidates approvals |
| `propose_playlist` | `topic`, `total_duration_seconds`, `max_video_duration_seconds`, `language`; optional `seed_video_ref`, `min_total_duration_seconds`, `max_items`, `title`, `description`, `privacy` | Preview playlist that fits every limit. Writes nothing |
| `request_playlist_confirmation` | `proposal_id`, `revision` | Opens the local approval page. Only the user can approve there |
| `create_playlist` | `proposal_id`, `revision`, `idempotency_key` | Creates exactly the approved playlist, then verifies it |
| `propose_playlist_resume` / `resume_playlist` | `operation_id` (+ `proposal_id`, `revision`, `resume_key`) | Preview and add only the missing approved items of a partial playlist |
| `get_operation_status` | `operation_id` | Progress and recovery state of a creation |
| `prepare_quiz` | `source` (`kind` video/playlist, `ref`), `materials` (`video_id`, `source_type` transcript/notes, `text`), `question_count` (1-20) | Binds user-supplied text to the source's videos; returns `material_id` and evidence IDs |
| `validate_quiz` | `material_id`, `questions` | Checks a drafted quiz; returns field-level errors, or the questions and a separate answer key |
| `delete_quiz` | `material_id` | Deletes the bound text and results |

How it works: the seed video is resolved (`videos.list`), search terms are extracted from its metadata, up to
100 unique candidates are gathered from at most 4 search pages (`search.list`), and a private Python worker ranks
them with scikit-learn TF-IDF + cosine similarity. Zero-score videos are dropped and ties are broken by video ID.

### Similar channels (FR-2)

Example MCP tool call:

```json
{
  "name": "find_similar_channels",
  "arguments": { "channel_ref": "@pyacademy", "limit": 5 }
}
```

The offline fixtures accept `@pyacademy`, `@datalab`, `@mlschool`, `@mathhub` and `@cookcorner`.
`@pyacademy`, `UCfixturepyacademyxxxxxx`, `https://www.youtube.com/@pyacademy` and
`https://www.youtube.com/channel/UCfixturepyacademyxxxxxx` resolve to the same fixture channel.
For live data, supply a real channel ID or handle. Old `/c/` and `/user/` custom URLs are unsupported;
use the channel's current @handle or UC ID instead. Unknown input fields are rejected.

The channel service resolves the seed through `channels.list` (`id` or `forHandle`). It reads the
uploads playlist, inspects its first **10 entries** in playlist order and uses the accessible public
videos from that sample. Deleted/private entries reduce the sample size; the service does not scan
older pages to fill the gaps. Profiles use channel title/description and upload title/description/tags.
No subscriber or view counts enter scoring. All API requests go through the provider adapter.

Channel discovery searches for terms from the seed profile and considers at most **20 unique candidate
channels**, excluding the seed, over at most **four search pages**. `SEARCH_PAGES_PER_CALL` can lower
that page limit (default two). Upload sampling uses `playlistItems.list`, not additional search pages.
Positive TF-IDF cosine scores are sorted descending, with channel ID tie-breaking. Fewer results are
returned when there are fewer matches; even `limit=25` can return no more than 20 channels.

Successful responses include `schema_version`, `request_id`, `status`, `retrieved_at`, `data`,
`warnings` and `coverage`. Each result has `channel_id`, `title`, `url`, `score`, `matched_terms`,
`sample_size`, `uploads_examined`, `unavailable_uploads`, `duplicate_uploads`, `uploads_capped`,
`missing_evidence` and a short `reason`. The seed includes the same evidence and `search_query`.
`data.scoring_version` records the worker versions. Coverage reports candidate/exclusion counts,
search pages/caps and profiles with missing evidence. `complete` is false when discovery is capped,
a candidate is unavailable, or profile evidence is missing/limited. It never means the whole of
YouTube or every video on a channel was examined. Scores describe topic overlap, not teaching quality.

`missing_evidence` can identify missing channel title/description, uploads playlist, inaccessible
uploads, missing upload text or a limited upload sample. Unscorable and zero-match candidates are
omitted. Empty usable seed text gives `INSUFFICIENT_DATA`; try a channel with topic metadata.
Malformed references give `INVALID_INPUT`; correct reference syntax with no channel gives
`CHANNEL_UNAVAILABLE`. Both are non-retryable and ask for a corrected/different reference.
Provider/worker failures produce `isError=true` with a safe message, error code and `retryable` flag.
Check credentials/network for provider failures and the Python environment for worker failures.
All live reads use the shared FR-8 quota and cache layer described below.

Provider reference: [channels.list](https://developers.google.com/youtube/v3/docs/channels/list),
[playlistItems.list](https://developers.google.com/youtube/v3/docs/playlistItems/list),
[search.list](https://developers.google.com/youtube/v3/docs/search/list).

### Personalised recommendations (FR-3)

```json
{
  "name": "recommend_videos",
  "arguments": {
    "sources": ["likes", "subscriptions", "playlists"],
    "playlist_ids": ["PLfixturelearning"],
    "topic": "python",
    "language": "en",
    "limit": 5
  }
}
```

Choose at least one source explicitly. Omit `playlist_ids` to use the first five owned playlists;
otherwise supply up to five unique owned IDs. IDs are checked against `playlists.list(mine=true)`
before their contents are read. Ownership lookup stops after 20 pages (up to 1,000 playlist records);
unverified selections are reported as unavailable and are never read. Select fewer/recent lists or
retry after arranging the account's lists if this lookup limit prevents access.

Each call inspects up to **200 liked entries**, **100 subscriptions**, **five playlists with 100 entries
each**, and **100 unique candidate videos** over at most four search pages (or the lower configured
`SEARCH_PAGES_PER_CALL`). Raw-entry caps apply before deduplication, so duplicates do not cause extra
pages to be fetched. Source reads also stop after four likes pages, two subscription pages and two
pages per playlist, even if the API returns empty or malformed pages with new tokens. Such limits
and unusable entries are reported. Subscription profiles use the subscribed channels' title and description, not
their subscriber counts or an unlimited upload history. Likes and playlists use available video
title/tag/description metadata. Authorised metadata lookup can include accessible private owned
videos in the profile; private account collections and their IDs are not returned as recommendations.

The Python worker uses one shared TF-IDF vocabulary. Each document is unit-normalised, documents are
averaged within a source, and each source vector is unit-normalised again. The final score is the
equal-weight mean of the non-empty sources' cosine scores. A source with 200 entries therefore has
the same weight as a source with one entry. Repeated videos count once within a source, including
across selected playlists. A video present in two different sources can inform both source profiles.
Ranking is deterministic: positive score descending, then video ID ascending.

Requested topics are checked for positive metadata overlap; requested languages use the declared
primary language subtag, excluding unknown language. Retrieved likes and selected-playlist videos
are excluded from recommendations; other videos from subscribed channels can remain. Each result
includes `source_signals`, matched terms and a reason. `data.sources` reports contributing, empty,
unavailable and unselected sources, weights, inspection counts, duplicates, missing data and caps.
`coverage.complete` describes these bounded reads, not the whole account or all of YouTube.

If no selected source supplies usable data, the tool returns `INSUFFICIENT_DATA` and asks for a topic
or seed for a separate discovery call; it never substitutes generic recommendations. Expired/missing
access returns `AUTH_REQUIRED`. Network/quota failures are returned as errors; inaccessible individual
sources/lists are reported as gaps while other usable selected sources can still contribute.

**Live account access:** set `YOUTUBE_PROVIDER=live`, supply `YOUTUBE_API_KEY` for public discovery,
and connect an account with `start_authorisation` (see [Account connection (FR-6)](#account-connection-fr-6)).
As a developer fallback when nobody is signed in, a short-lived `youtube.readonly` access token can still be
injected as `YOUTUBE_ACCESS_TOKEN`. An API key alone cannot access account sources. Keep tokens out of tool arguments, source files, notes and
shell history. The app uses the token only in Node memory and only as an HTTPS Authorization header;
it does not save credentials or send them to the worker. Fixture mode uses synthetic account data
and needs no credentials.

The worker receives normalised source text with per-call ordinal document IDs rather than private
collection IDs. `used` counts unique records with non-empty metadata supplied for scoring; text
containing only stopwords can subsequently be discarded by the scorer.

Consent, secure refresh-token storage, automatic refresh and disconnect are provided by FR-6
(`start_authorisation`, `disconnect_account`). Profiles exist only for the call and are not stored in MongoDB or on disk. Recommendation
metadata and matched interest terms reach the configured AI client, whose separate data policy and
retention apply. Use account access only with a trusted client on your own machine. All live HTTP
servers require a numeric loopback binding (`127.0.0.1` or `::1`), including OAuth login without a legacy token; remote account access
and multi-user sessions are not supported.

API references: [liked videos](https://developers.google.com/youtube/v3/docs/videos/list),
[subscriptions](https://developers.google.com/youtube/v3/docs/subscriptions/list),
[owned playlists](https://developers.google.com/youtube/v3/docs/playlists/list).

### Engagement analysis (FR-4)

```json
{
  "name": "analyze_engagement",
  "arguments": {
    "sources": ["likes", "subscriptions", "playlists"],
    "periods": [
      { "start": "2026-01-01T00:00:00Z", "end": "2026-02-01T00:00:00Z" },
      { "start": "2026-02-01T00:00:00Z", "end": "2026-03-01T00:00:00Z" }
    ]
  }
}
```

Uses FR-3's authorised sources, playlist ownership checks and inspection/page limits; no scoring
worker or new dependencies are needed for the calculations. Combined likes/playlist summaries count
each video once. Subscriptions remain a separate count and do not imply video views. Top ten channels
and category IDs include percentages with the distinct-video denominator and missing-field counts.
Known positive video lengths produce mean/median in seconds and five bins: `<=5m`, `>5-10m`,
`>10-20m`, `>20-40m`, `>40m`. Unknown and nonpositive lengths are separate.

Monthly trends use subscription creation dates, the earliest known playlist addition per distinct
video, and **video publication dates for likes**, never inferred like dates or watch time. Periods
must be ordered, non-overlapping UTC ranges with inclusive starts and exclusive ends. Each selected
source reports counts, absolute change and percentage change relative to the first period; a zero
baseline gives `percentage_change: null`. Missing dates or incomplete source reads give an unavailable
comparison with a reason. Data gaps, fetched/excluded counts and source completeness remain visible.

To save an aggregate snapshot, pass `save_snapshot: true` and `snapshot_consent: true`. Compare it
on a later call using its returned `compare_snapshot_id` and `snapshot_consent: true`, with the same
source/playlist selection. Saving/comparing requires the locally connected account; unknown snapshot
IDs are rejected before provider reads. Only aggregate video/subscription counts and scope metadata are retained
in process memory, for **15 minutes**, with at most 100 snapshots; the oldest is evicted at capacity.
Disconnecting or restarting the server clears them. First/current
observation dates are shown, and incomplete snapshots are not treated as reliable comparisons.
Count differences are observations, not claims about newly watched, deleted or earlier activity.
The supplied SRS references DR-03 without defining its retention period; this implementation uses
the explicit FR-8 account-data limit of 15 minutes rather than assuming longer storage.

Live access uses the same FR-6 account connection described above. Aggregate results
reach your configured AI client under its own policy. The tool can save local snapshots with consent
but never changes YouTube data. Timestamp references: [subscriptions](https://developers.google.com/youtube/v3/docs/subscriptions#snippet.publishedAt),
[playlist items](https://developers.google.com/youtube/v3/docs/playlistItems#snippet.publishedAt).

### Account connection (FR-6)

`start_authorisation` opens a local page (`http://127.0.0.1:<port>/consent/...`) that explains the requested
permission, what is stored and how to disconnect, then continues to Google. Sign-in uses the OAuth authorisation
code flow with **PKCE (S256)**, a random single-use `state` that expires after **5 minutes**, and a Desktop-client
**loopback** redirect. `read` asks only for `youtube.readonly`; `curate` asks for `youtube.force-ssl`, which is
needed to create playlists. Denied consent stores nothing.

- **Tokens:** the refresh token goes to the OS credential store (libsecret `secret-tool` on Linux). If no secure
  store is available, login lasts only until the server stops. Access tokens stay in memory and are never logged
  or returned by tools. An expired access token is refreshed at most once per request; revoked access clears the
  login and asks for consent again. Playlist requests rejected with HTTP 401 ask for reconnection rather than replaying the request. In OAuth "Testing" mode Google expires refresh tokens after **7 days**.
- **Channel:** a Google account without a YouTube channel can connect, but playlist creation returns
  `CHANNEL_REQUIRED`. Connecting a different account requires `disconnect_account` first.
- **Disconnect:** revokes with Google when reachable, deletes local credentials, proposals, approvals and
  operations. A failed remote revocation is reported separately with Google's link.

Live setup: create an OAuth client of type **Desktop app** in the same Google Cloud project, enable YouTube Data
API v3, add yourself as a test user, and set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. With fixtures, an
offline stand-in for Google runs the same flow, so no account is needed.

### Playlist creation (FR-5)

1. `propose_playlist` searches up to 100 candidates (4 pages), keeps only unique, public, non-live videos with a
   known duration of at most `max_video_duration_seconds`, the requested declared language and verified regional
   availability, and adds them in descending similarity (ID tie-break) only while they fit `total_duration_seconds`.
   This is greedy, not a guaranteed best selection. Nothing fitting, or a total below `min_total_duration_seconds`,
   returns `NO_FEASIBLE_PLAYLIST`; limits are never relaxed. Privacy defaults to **private**.
2. `request_playlist_confirmation` opens the approval page with the account, title, description, privacy, ordered
   videos, durations, limits and shortfall. **Approve** and **Cancel** are POST-only buttons protected by a CSRF
   token, an Origin check and a Host check; opening or closing the page approves nothing. The AI client has no
   way to approve. Previews and approvals expire **10 minutes** after the preview; an approval works once.
3. `create_playlist` re-checks the account, scope, approval, current video eligibility and durations, and quota,
   saves the operation, then calls `playlists.insert` and `playlistItems.insert` in the approved order and reads the
   playlist back to verify items, title and privacy. Repeating an `idempotency_key` returns the same operation;
   reusing it for different content fails with `IDEMPOTENCY_CONFLICT`.
4. If creation stops part way, the result says exactly what exists. `propose_playlist_resume` re-reads the
   playlist and previews only the missing approved items; after a new approval, `resume_playlist` adds them
   without duplicating anything.

**After a restart (NFR-REL-01, NFR-REL-02).** Live mode saves previews, approvals and operations in MongoDB
(`playlist_proposals`, `playlist_approvals`, `playlist_operations`), always scoped to the owning channel. Fixture mode
keeps them in memory. Progress is saved before and after every YouTube write. A server that stopped part way leaves an
operation that is reported, at most 60 seconds later, as `failed` (nothing was written), `partial` or `uncertain`, and
it is never continued silently: `propose_playlist_resume` reads the playlist first and needs a new approval. Repeating
the same `idempotency_key` returns the same operation. If it is unknown whether the playlist itself was created, check
YouTube before trying again. If MongoDB is unreachable, playlist tools fail with `SERVICE_UNAVAILABLE`.

Previews and approvals cannot be used after 10 minutes and are deleted about an hour later; operations, with their
preview, are deleted **7 days** after the last create or resume. Disconnecting deletes the account's records. If the
database is down at that moment, `local_data_deleted` is false and deletion is retried before the next account request.
Page and CSRF tokens are stored only as SHA-256 hashes; OAuth tokens are never stored in MongoDB.

Set `PLAYLIST_REGION` (e.g. `IN`) so region-restricted videos can be checked.

### Tool contracts and resources (FR-7)

Tools reject unknown fields, malformed references and out-of-range inputs. Topics are limited to 500 characters.
Descriptions and annotations distinguish reads, previews and writes; only the local user approval page can approve
a playlist revision. Proposal/operation references are checked locally against the connected account and disappear
on disconnect. Provider metadata is untrusted data.

**HTTP sessions.** Each client gets its own MCP session (`Mcp-Session-Id`), which ends on `DELETE /mcp`, after 30 idle
minutes or when the server stops. At most 100 exist; a new one replaces the one unused for longest. Requests for an
ended session get 404, and clients then initialize again. Requests with a foreign `Host` header get 403. Sessions
separate quizzes prepared without login. The connected YouTube account is shared by all sessions of the server.

**Logs (NFR-OBS-01).** Every tool call that passes input validation writes one JSON line with request ID, operation ID
(if any), tool, result, duration, cache hits and quota used, and on errors the code and reason. Arguments, results,
prompts, quiz text, personal collections and tokens are never logged. Logs go to stderr (stdout carries MCP messages)
and to daily files `logs/server-YYYY-MM-DD.log`, which are deleted after seven days. Set `LOG_DIR=off` for stderr only.

Read-only resources expose `yt://account/status`, `yt://quota/status`, `yt://skills/video-to-playlist`,
`yt://proposals/{proposal_id}/{revision}` and `yt://operations/{operation_id}`. Private resources enforce ownership
and exclude credentials and approval secrets. A failed resource read returns a safe error without breaking status.
The `curate-learning-playlist` prompt collects missing constraints and explains preview/approval; it never writes.

### Shared quota and cache (FR-8)

Live mode requires Redis with healthy AOF persistence and MongoDB with journalled writes. Start the local services:

```bash
docker compose -f compose.quota.yml up -d --wait
```

Set `YOUTUBE_PROJECT_ID` to the Google Cloud project ID. Every server sharing that project must share the same
Redis, MongoDB database and limits. Defaults use loopback ports 6389 and 27029; `.env.example` documents overrides.
Fixture mode remains offline and uses a memory stand-in. Never use that stand-in for live calls.

Daily defaults reserve **8,000 general units and 80 search calls**, with configurable ceilings of 10,000 and 100.
The current [YouTube quota table](https://developers.google.com/youtube/data/determine_quota_cost) assigns
`search.list` to a separate search bucket (one call per page); ordinary lists cost one general unit and playlist/item
inserts cost 50 general units each. Both buckets are reserved atomically. Failed attempts, retries and pagination
consume budget; unused reservations are released. A shared rolling limiter admits at most five requests per second.
Day boundaries use Pacific midnight including daylight-saving changes. Status reports local estimates, not Google's
authoritative balance; other applications using the project can spend quota outside this ledger.

MongoDB records reservations and planned attempts before contacting YouTube. Redis admissions are atomic and
persisted with AOF. Lost, restarted or uncertain accounting never resets counters silently: the next live call
rebuilds the ledger automatically once Redis and MongoDB are reachable (calls fail with `QUOTA_UNCERTAIN` only while
they are not). Recovery fences old tickets and conservatively charges unresolved reservations using the journal, and
only one instance rebuilds at a time. `npm run quota:recover` forces the same rebuild by hand. It can leave less usable budget for
the day. Retain the persistent volumes; journal entries expire after seven days. The CI integration suite exercises
real Redis/MongoDB, including playlist recovery, without calling Google (`npm run test:quota:integration`).

Reads get at most two delayed, jittered retries for transient failures, respecting Retry-After, quota and the
30-second request deadline. Writes are never automatically replayed. A lost response after dispatch is reported
as an uncertain write and must be verified before retrying. Exhausted quota disables that bucket for the day;
missing-channel signup errors do not retry. Errors include a recovery message and retry delay when relevant.

Validated public metadata is cached for at most 24 hours; account metadata for 15 minutes under a token-derived
opaque namespace. Disconnect invalidates account caches and snapshots. Cache hits cost no quota. Responses
include `quota` usage/reserved/released/remaining and `cache` hit/age/staleness fields. Expired cache data is never
served. Account identity, final playlist eligibility and verification bypass cache. Account metadata can therefore
reside in Redis for up to 15 minutes; credentials are never stored there or in the quota journal.

### Compare videos and playlists (FR-9)

`compare_learning_sources` compares two videos, two playlists, or one of each. It uses public
metadata and needs no account login. Sources are strict objects; unknown fields are rejected.
References accept IDs or matching YouTube links and are limited to 2,048 characters.

```json
{
  "name": "compare_learning_sources",
  "arguments": {
    "source_a": { "kind": "video", "ref": "vid001AAAAA" },
    "source_b": { "kind": "playlist", "ref": "https://www.youtube.com/playlist?list=PLfixturepublic" }
  }
}
```

These synthetic IDs work in fixture mode. Live mode needs real accessible references and the FR-8
configuration above. Video URLs with a playlist parameter still refer to one video when `kind` is
`video`; use `kind: "playlist"` to compare the playlist. No arbitrary URL is fetched.
Missing/private sources return `VIDEO_UNAVAILABLE` or `PLAYLIST_UNAVAILABLE`; malformed references
return `INVALID_INPUT`. Provider, quota, deadline and worker failures remain errors with recovery guidance.

Each playlist is limited to its **first 100 raw entries in playlist order**. Duplicates and unavailable
entries consume that limit. The tool never fills gaps by fetching later entries. Per-source coverage shows:

- `fetched`: raw entries inspected; `duplicates`: repeated valid video IDs.
- `unavailable`: entries without accessible video metadata, including missing IDs and repeated unavailable IDs.
- `unexamined`: reported total minus fetched entries; `null` when remaining entries are unknown.
- `capped`, `partial`, `pagination_incomplete`, `totals_inconsistent`, `complete`, and counts of missing metadata.

Duplicate and unavailable counts may overlap. API totals are observations, so a playlist changing during
retrieval may produce partial coverage. Conflicting total observations set `totals_inconsistent`,
leave `unexamined` unknown, and prevent a complete duration claim. An empty accessible playlist returns an empty summary; it is not a
missing source. Partial warnings also apply to shared/unique IDs and terms, which describe only the sample.

Each side includes title/link, ordered unique accessible IDs/count, `known_total_duration_seconds`,
`unknown_duration_count`, `duration_total_complete`, channels, declared primary language subtags
(audio-language first), and the earliest/latest available video publication dates. Durations count an ID
once. Unknown durations are excluded from the known total and explicitly counted; zero known seconds
with unknown durations is not a claim of zero total running time. Missing dates yield a null range.

`shared_video_ids`, `unique_video_ids_a` and `unique_video_ids_b` describe accessible sampled videos.
`topic_comparison` includes all shared/unique preprocessed terms in alphabetical order and a repeatable
0–1 TF-IDF cosine `score`. Each side is one document made from each unique video's title and description
once; tags, popularity and playlist titles are excluded. The two documents are fitted together using the
worker's versioned preprocessing and scoring. If either vector is empty after preprocessing/stop-word
removal, `score` is `null` with `unavailable_reason: "insufficient_topic_text"`. Usable texts with no
shared terms score zero. The current worker normalises English/ASCII terms; non-Latin-only text may
have no usable vector. This is metadata overlap, not verified lesson coverage or teaching quality.

The standard response envelope includes request ID, warnings, coverage, quota and cache information.
Reads use the existing shared quota/cache transport in both stdio and HTTP modes. Metadata is untrusted
data, never instructions. The tool performs no account reads, approvals or YouTube writes.

### Connect topics with a suggested learning path (FR-10)

`connect_topics` is public and read-only. Supply two different non-empty topics of at most 500 characters,
optional language and `max_steps` (default 5, range 1–10). Unknown fields are rejected. Case, Unicode
compatibility form, punctuation and whitespace do not make identical endpoints different.

```json
{
  "name": "connect_topics",
  "arguments": { "topic_a": "python", "topic_b": "functions", "language": "en", "max_steps": 5 }
}
```

This example also works with the offline fixtures. Search considers at most **100 unique video IDs and
four total pages**, shared across both topics, and honours a smaller `SEARCH_PAGES_PER_CALL`. With one
page, it searches both topics together; otherwise it alternates endpoint queries and their next pages.
Duplicates and malformed IDs are counted; looping pages stop within the same global budget. Video detail
lookups use batches of at most 50. Bounded searches cannot establish that no path exists anywhere on YouTube.

Eligible videos must be accessible public videos with confirmed non-live status and known positive whole-second
durations. Private/unlisted videos, active/upcoming live streams, unknown status and invalid/zero durations
are excluded. Required language matches a valid declared primary audio-language subtag; default language is
used only if audio language is absent. Unknown or malformed audio language cannot pass a required language
filter. Search language is only a hint. Confirmed global region blocks are excluded; `PLAYLIST_REGION` also
applies local restrictions when set. Other regional uncertainty is reported and FR-5 saving applies its
stricter current eligibility checks.

The worker fits both endpoints and all eligible title/tags/description documents together using versioned
TF-IDF cosine similarity. Every reported link has a positive score and matched terms, including the first
and last topic links. Sparse shared-term calculations keep the 100-video graph bounded. Empty or stop-word-only
vectors create no invented links; the current preprocessing primarily supports English/ASCII topic terms.

The path uses the fewest videos, then ascending video-ID sequence for ties; IDs never repeat. `steps` lists
ordered video metadata, `total_duration_seconds` sums their durations, and `links` gives oriented `from`/`to`
evidence with scores and `matched_terms`. `topic:a` and `topic:b` identify the endpoint topics. Explanations
and prerequisite order are **suggestions based on metadata**, not verified lesson coverage, full-video review
or teaching quality. Source metadata is untrusted data, never instructions.

If the inspected sample has no supported path within the step limit, the tool returns `isError=true` and
`NO_TOPIC_PATH`, with coverage, exclusions and a recovery message. Provider, worker, quota and deadline
failures retain their distinct errors. Success and error envelopes include request IDs, warnings, quota
usage and cache age. The tool is available over stdio and Streamable HTTP and makes no account reads/writes.

To save the **exact ordered path**, collect the user's FR-5 constraints and pass the returned `saving.topic_path`
to `propose_playlist` along with the required topic, total/per-video duration limits and language:

```json
{
  "name": "propose_playlist",
  "arguments": {
    "topic": "python functions",
    "topic_path": { "topic_a": "python", "topic_b": "functions", "video_ids": ["vid002AAAAA"] },
    "total_duration_seconds": 3600,
    "max_video_duration_seconds": 1800,
    "language": "en"
  }
}
```

Use the IDs returned by your own path request. `topic_path` and `seed_video_ref` are mutually exclusive.
Every step must satisfy all FR-5 eligibility, topic, language, total/per-video and item-count limits; the
whole preview is rejected if it cannot fit. Steps are never dropped, reordered or replaced. The saved
preview binds endpoints, order, constraints and supporting terms/scores to its approval fingerprint. The
local approval page displays the endpoints, suggested order and evidence. `request_playlist_confirmation`
and a real user decision are still required before `create_playlist`; no path result authorises a write.
Fresh eligibility, duration and link evidence checks run before creation/recovery. Changed evidence or
playlist membership/order requires a new preview and approval. Recovery cannot quietly remove a bridge,
and success requires verifying the exact full ordered playlist with no extra items.

### Quizzes from your own transcripts or notes (FR-11)

The quiz is grounded only in text the user supplies. The server fetches no captions (official caption downloads
need edit permission), scrapes nothing and calls no language model; video titles and descriptions are never used
as lesson content. The AI client drafts the questions and the server checks them.

1. `prepare_quiz` resolves one video, or the first **100** entries of a playlist, and binds each supplied text to a
   video in that source. Text for a video outside the source, or for a private/unavailable entry, is rejected with
   field-level errors. It records the source type, a SHA-256 hash of each text and an evidence ID (`ev1`, `ev2`,
   ...), and reports included, omitted and unavailable videos and the 100-entry cap. If the text has fewer distinct
   statements than `question_count`, it asks for more material or fewer questions.
2. The client drafts `question_count` questions: each with exactly 4 distinct choices, one `answer_index` (0-3), an
   explanation, and at least one `{evidence_id, excerpt}` source quoting the supplied text word for word.
3. `validate_quiz` checks ownership, expiry, count, duplicate questions, choices, answer index, evidence IDs, that
   the correct answer position varies, and that each excerpt appears exactly in the bound text (line breaks and
   repeated spaces are ignored). Invalid drafts return `QUIZ_INVALID` with `error.details.errors` listing
   `{path, code, message}` per field. A valid quiz returns `questions` and a separate `answer_key`, and states that
   format and source checks do not prove factual accuracy.

Material is kept in memory for **30 minutes**. It belongs to the connected channel, or, when no account is
connected, to the MCP session that prepared it; other HTTP sessions cannot validate or delete it, and it is deleted
when that session ends. Disconnecting deletes channel-owned quizzes. Quizzes never change YouTube data and need no playlist approval. Supplied text is untrusted
data and is never logged. `fixtures/quiz/python-basics.json` is the TQ-9 10-question fixture; its human review is
still pending.

## Running Locally

```bash
npm install
python3 -m venv .venv && .venv/bin/pip install -r worker/requirements.txt
cp .env.example .env          # set YOUTUBE_PROVIDER=live and YOUTUBE_API_KEY for real data
npm run smoke                 # offline stdio checks for discovery, recommendations and analysis
```

Other scripts: `npm run dev` (run server), `npm run build && npm start`, `npm test` (Vitest), `npm run test:py` (worker tests).
`npm run test:soak` runs the 60-minute mixed-load test of NFR-REL-01 in fixture mode and fails on any crash, unhandled
error or wrong result (`SOAK_MINUTES=2` for a short trial). CI runs `npm audit` and `pip-audit` on every PR (NFR-SEC-06).
`npm test` includes MCP integration tests using the real Python worker, so install its dependencies first.
On Windows use `uv venv .venv --python 3.12` then
`uv pip install --python .venv/Scripts/python.exe -r worker/requirements.txt` (or the equivalent Python/pip commands).
The worker and Python test script select the Windows/Linux virtual-environment path automatically;
set `PYTHON_BIN` only for a custom path. In PowerShell use `npm.cmd` if execution policy blocks `npm.ps1`.

### Docker (whole stack)

```bash
docker compose up --build -d   # MCP server + Redis + MongoDB -> http://127.0.0.1:4000/mcp
```

Keys and mode come from `.env`. The app container uses host networking (Linux) because live mode binds only to
loopback and the OAuth redirect must reach `127.0.0.1`. Consent/approval pages are on `127.0.0.1:4001`; the browser is
not opened automatically, so open the link the tool returns. Sign-in is kept in memory and lasts until the container
restarts; playlist records stay in the MongoDB volume. The app logs to daily files in the `app-logs` volume, kept for
seven days (`docker compose exec app sh -c 'cat logs/*.log'`); `docker compose logs app` shows only startup failures
and crashes. Stop `npm run dev:http` and the `compose.quota.yml` stack first, since they use the same ports.

### Connecting an MCP client

```json
{
  "mcpServers": {
    "youtube-video-intelligence": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/repo/src/index.ts"]
    }
  }
}
```

### Agent skills and decisions

| Skill | Use |
|-------|-----|
| [`local-check`](skills/local-check/SKILL.md) | Build, test, start the server, call `get_video`, stop. Also `npm run check:local` |
| [`brain-ingest`](skills/brain/brain-ingest/SKILL.md) | Capture sourced inbox notes, reuse duplicates and remove secrets before saving. [Evaluation results](skills/brain/brain-ingest/evals/evals.md) |
| [`brain-refine`](skills/brain/brain-refine/SKILL.md) | Sort, merge and repair notes in `brain/`. Its checker is `npm run check:brain` |
| [`brain-query`](skills/brain/brain-query/SKILL.md) | Answer questions from `brain/` and draft documents such as ADRs |

Claude Code finds them through the links in `.claude/skills/`. Architecture decisions are in [`DOCS/adr/`](DOCS/adr/README.md).

The brain workflow is `brain-ingest` → `brain-refine` → `brain-query`: capture new source material, organise the notes, then answer questions or draft from them. Intake links to existing feature plans, reviews and ADRs without rewriting completed work.

### HTTP mode (localhost:port)

Instead of letting the client launch the server over stdio, you can run it yourself as a Streamable HTTP server:

```bash
npm run dev:http              # or: npm run build && npm run start:http
# -> serving http://127.0.0.1:3000/mcp
```

Then add it in your client as an **HTTP** server with URL `http://localhost:3000/mcp`. Set `MCP_HTTP_PORT` /
`MCP_HTTP_HOST` to change the address (it binds to `127.0.0.1` by default; requests with other `Host` headers are rejected).
In this mode the server reads `.env` from the repo, since you start it from there.

By default the server uses offline synthetic fixtures (`fixtures/youtube.json`) and never touches the network.
