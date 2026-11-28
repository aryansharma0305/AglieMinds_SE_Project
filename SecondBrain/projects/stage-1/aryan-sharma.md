My part is basically all the public search stuff and the MCP side. Overall plan is in [[stage-1-plan]].

**FR-1** is done in basic form (commit `143b221`). Seed video -> keywords from python -> search upto 4 pages / 100 candidates -> TF-IDF rank -> sort by score then id. Still pending things: `get_video` tool is not there (local-check needs it), result format is missing schema_version and quota, schemas dont reject unknown fields yet, and no nock tests for the live provider.

**FR-2 similar channels** - resolve channel from id or @handle using channels.list. Wrong format and channel not found should give different errors. Profile will be title + description + max 10 recent uploads, then search max 20 channels and rank by TF-IDF. Subscriber count should not matter at all. If a channel can't be scored we dont make up a score.

**FR-9 compare** - two sources, each a video or playlist (first 100 items). Show count, total duration, unknown durations seperately (not as 0), channels, languages, shared videos and one similarity score.

**FR-10 connect topics** - my idea is to make a graph of videos where edge = similarity > 0, then find path from topic A to topic B where the weakest link is strongest, max_steps videos. If no path then NO_TOPIC_PATH, we will not add random videos. Not fully sure about this approch, will discuss with you guys.

**FR-7** - I will split server.ts per person, add the resources (yt://account/status, yt://quota/status etc) and the curate-learning-playlist prompt.

Skills: local-check (build, test, start, call get_video, report pass/fail) and brain-query.

For stage 1 I will do AGENTS.md, CI skeleton, branch protection, and my research notes on MCP spec, TF-IDF, modular monolith and youtube search api. Also ADR for monolith + python worker.

One worry - search.list is 100 units per page, so FR-2 and FR-10 can eat quota fast. Need to fix default pages with Karan.
