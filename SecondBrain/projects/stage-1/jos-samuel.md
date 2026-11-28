I am taking the account analysis features and also the MCP side and quota, since every tool goes through these. See [[stage-1-plan]] for full split.

FR-3 recommendations - likes, subscriptions and own playlists. Limits are 200 likes, 100 subs, 5 playlists x 100. Each source has equal weight. If nothing is there we return INSUFFICIENT_DATA and ask for topic, we should not call it personalised then. Need Aryans login (FR-6) for the account data, till then I will use fixtures.

FR-4 analysis is mostly simple maths on the fetched data - top channels/categories, duration bins, trends, comparing two periods. Main thing is we dont have watch history so we cant invent like dates or watch time. Zero baseline = percentage undefined.

FR-7 MCP side - I will split server.ts so each of us has own tools file. Every tool needs proper schema which rejects unknown fields. Same result format for all tools (schema_version, status, warnings, coverage, quota) and error format with retryable flag. Also the resources like yt://account/status and yt://quota/status, and the curate-learning-playlist prompt.

FR-8 quota - first a dummy QuotaGate so Aryan and Karan are not blocked. Later redis lua script to reserve both buckets together, general 8000/day and search 80/day. Every call charged including retries, cache hits free. Max 2 retries, never retry quotaExceeded. Reset at pacific midnight, have to test DST also. Cache 24h for public data and 15 min for account data.

Skills - brain-ingest first so all of us can start adding research notes, and local-check later since it calls the MCP tools.

My research notes: MCP spec, redis lua scripts, youtube quota costs, mongo TTL indexes.

doubt - if redis restarts and we lose the quota count, how do we rebuild it safely?? SRS says use a journal in mongo, need to sit with Aryan on this since he has mongo.
