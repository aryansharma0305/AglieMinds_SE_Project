my part - FR-2, FR-9, FR-10. all public search stuff, no login needed. also docker. ref [[stage-1-plan]]

all three reuse FR-1 search + python scoring, so will follow Aryans FR-1 pattern

FR-2 similar channels
- channel from UC id, @handle or url, using channels.list
- wrong format and channel not found = different errors
- profile = title + description + max 10 recent uploads
- max 20 candidate channels, 4 pages, skip the seed
- subscriber count not used at all
- if cant score a channel dont make up a score

FR-9 compare
- two sources, video or playlist (first 100 items)
- count, total duration, unknown durations seperate (not 0), channels, languages
- shared videos + one similarity score

FR-10 connect topics
- graph of videos, edge if similarity > 0
- find path from topic A to B, max_steps videos
- no path = NO_TOPIC_PATH, never add random videos
- not sure yet about the path algo, will discuss

docker - one image with node + python, mongo and redis in compose, not exposed outside. stdio has to keep working.

skills - brain-refine and brain-query

stage 1 todo - dockerfile, docker build in CI, research notes (channels.list forHandle, tf-idf, docker + mcp stdio, graph path algos)

imp: search.list is 100 units per page, FR-2 and FR-10 can eat quota fast. need to fix default pages with Jos (quota)
