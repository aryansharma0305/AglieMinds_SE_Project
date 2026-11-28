my part - FR-5 playlist creation and FR-8 quota. also docker and the approval page. ref [[stage-1-plan]]

quota first since everyone needs it
- dummy QuotaGate first (no-op + in memory), so Aryan and Jos are not blocked
- later redis lua script to reserve both buckets together. general 8000/day and search 80/day (app limit)
- every call charged incl. retries, cache hits free
- max 2 retries, never retry quotaExceeded
- reset at pacific midnight, need to test DST also
- cache 24h for public data, 15 min for account data

FR-5 flow: propose -> preview -> user approves on local page -> create
- pick videos greedy by similarity untill total time fits. no relaxing constraints by ourself
- proposal expires in 10 min. any edit = new revision, old approval invalid
- approval only by POST from the local page with csrf token. AI client cant approve, GET cant approve
- before creating recheck everything again (approval, videos still available, quota)
- idempotency key so same request twice dont make 2 playlists
- if it fails halfway save what happened and allow resume of only missing items

imp: any negative case (no approval, expired, forged) = zero writes to youtube. will write these tests first.

docker - one image with node + python, mongo and redis in compose, not exposed outside. stdio has to keep working.

skills - video-to-playlist (this is the main demo one) and brain-refine

stage 1 todo - quota stub, dockerfile, docker build in CI, research notes (yt quota costs, redis lua, idempotency keys, csrf), ADR for quota and approval

not sure yet - is playlistItems.insert response enough to verify order or need extra list call
