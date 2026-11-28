# YouTube Video Intelligence MCP Server

An AI-powered MCP server that helps users discover, analyse, and curate educational YouTube content using the official **YouTube Data API v3**.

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

## Current Status (FR-1 and FR-2)

This build implements **FR-1 Similar Videos** and **FR-2 Similar Channels**.
The other features listed above are planned and not yet implemented.

| Tool | Inputs | Purpose |
|------|--------|---------|
| `find_similar_videos` | `video_ref` (ID or URL), optional `limit` (1-25, default 10), optional `language` (e.g. `en`) | Ranked videos with similar title/tag/description metadata, with scores, matched terms and coverage |
| `find_similar_channels` | `channel_ref` (channel ID, @handle or channel URL), optional `limit` (1-25, default 10) | Ranked channels using channel title/description and a sample of recent uploads, with scores, matched terms and evidence limits |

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
Shared quota reservation and caching (FR-8) are not implemented yet; no quota reservation is claimed.

Provider reference: [channels.list](https://developers.google.com/youtube/v3/docs/channels/list),
[playlistItems.list](https://developers.google.com/youtube/v3/docs/playlistItems/list),
[search.list](https://developers.google.com/youtube/v3/docs/search/list).

## Running Locally

```bash
npm install
python3 -m venv .venv && .venv/bin/pip install -r worker/requirements.txt
cp .env.example .env          # set YOUTUBE_PROVIDER=live and YOUTUBE_API_KEY for real data
npm run smoke                 # offline stdio checks for both tools, including error cases
```

Other scripts: `npm run dev` (run server), `npm run build && npm start`, `npm test` (Vitest), `npm run test:py` (worker tests).
`npm test` includes MCP integration tests using the real Python worker, so install its dependencies first.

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
