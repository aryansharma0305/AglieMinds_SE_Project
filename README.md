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

## Current Status (v0.1 — FR-1 only)

This build implements only **FR-1 Similar Videos** as a single MCP tool, `find_similar_videos`.
The other features listed above are planned and not yet implemented.

| Tool | Inputs | Purpose |
|------|--------|---------|
| `find_similar_videos` | `video_ref` (ID or URL), optional `limit` (1-25, default 10), optional `language` (e.g. `en`) | Ranked videos with similar title/tag/description metadata, with scores, matched terms and coverage |

How it works: the seed video is resolved (`videos.list`), search terms are extracted from its metadata, up to
100 unique candidates are gathered from at most 4 search pages (`search.list`), and a private Python worker ranks
them with scikit-learn TF-IDF + cosine similarity. Zero-score videos are dropped and ties are broken by video ID.

## Running Locally

```bash
npm install
python3 -m venv .venv && .venv/bin/pip install -r worker/requirements.txt
cp .env.example .env          # set YOUTUBE_PROVIDER=live and YOUTUBE_API_KEY for real data
npm run smoke                 # spawn the server over stdio and call find_similar_videos
```

Other scripts: `npm run dev` (run server), `npm run build && npm start`, `npm test` (Vitest), `npm run test:py` (worker tests).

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
