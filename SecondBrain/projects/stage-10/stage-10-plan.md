# Stage 10 - Karan Mansuria's FR-10 thought process

I am Karan Mansuria and this is my thinking for FR-10, connecting one topic to another. This follows my work in [[stage-9-plan]] and the assignment in [[karan-mansuria]]. I am writing this note before the feature code.

## Goal

I want to give topic A and topic B and get a short list of videos that can connect them. This is a suggested learning path from metadata. I cannot say I watched the videos or proved the prerequisite order is correct. The title and description can be wrong also, so the result should explain its limits.

For FR-10.1 I will add `connect_topics` with `topic_a`, `topic_b`, optional `language` and `max_steps`. The default is five videos and allowed range is one to ten. Each topic must be non-empty and at most 500 characters. I will normalise case, Unicode form, punctuation and spaces when checking endpoints. Same normalised topics should ask the user for different topics, before spending quota.

## Search

I will inspect at most 100 unique video IDs and four search pages in total, not four pages for each topic. I will also honour the configured page limit if it is smaller. With one page I will search both topics together. Otherwise I will alternate searches for the two endpoints and their next pages. This is my chosen search strategy, not a promise that I searched all of YouTube.

Repeated IDs will count once. Missing and malformed IDs will be counted separately. I will stop repeated pagination tokens so a broken page does not cause extra calls. The shared FR-8 layer will still charge attempts, apply retries and rate limits, enforce deadlines and label cached results. Video details will be fetched in batches of at most 50 IDs.

## Videos I can use

For FR-10.2 I will only use accessible public videos with confirmed non-live status and a known positive duration. Private, unlisted, active/upcoming live videos and videos with unknown eligibility should not enter the path. Unknown duration is not zero seconds. If language is requested, I will use the primary audio language, falling back to the default language only when audio language is absent. Unknown or mismatched language will be excluded; search language is only a hint.

## How I will connect them

I considered scoring every pair in separate worker calls, but that repeats TF-IDF fitting and makes the scores harder to compare. Embeddings would be another way, but our SRS and existing project uses TF-IDF. I will fit both topics and the eligible videos together in one operation in the Python worker. Video text will use the existing metadata representation: title, tags and description. Popularity will not affect links.

I will make a graph with topics and videos as nodes. An edge needs a positive TF-IDF cosine score and matching terms. Topic A must connect to the first video, every video must connect to the next, and the final video must connect to topic B. A direct topic-to-topic edge is not a video path.

I will use breadth-first search to find the fewest videos that connects the endpoints, up to max_steps. Video IDs will break ties, so the same sample and scoring version give the same answer. A video cannot appear twice. I am not claiming this is the best teaching order or the strongest possible path.

## What I will return

For FR-10.3 I will show the ordered videos and links, their durations, total duration, and a score and matched terms for every link including both endpoints. Explanations and prerequisite order are suggestions from metadata. The response will say source text is data, not instructions.

If there is no path in the sample, I will return `NO_TOPIC_PATH` with coverage, exclusions and warnings. I wont invent a video or add unrelated content to make the answer look complete. Provider failures, quota failures and worker failures must stay distinct errors. The user can try broader topics or a different step limit.

## Saving a path

`connect_topics` itself will be read-only and will not require login. If the user wants to save the result, they still need the FR-5 topic, total-duration limit, per-video limit, language and approval. I will add an optional `topic_path` to `propose_playlist` containing endpoint topics and the ordered video IDs. The server must recheck those IDs and their links, preserve the exact order, and reject the whole proposal if a constraint fails. I wont silently cut a bridge or replace a video.

The existing local approval page, fingerprint, expiry, account checks and `create_playlist` flow will remain responsible for writes. Before writing, current eligibility, durations and topic links must be checked again. Changed evidence needs a new preview and approval. Resume must also keep the full approved path rather than quietly dropping a missing bridge. The preview should tell the user it is a suggested path from metadata.

## Order

1. Finish this note and add it to the Second Brain index and log.
2. Write failing tests for endpoint validation, graph links, shortest paths and tie-breaking.
3. Add one Python graph operation and the bounded TypeScript search/path service.
4. Register the strict read-only MCP tool in stdio and HTTP, including coverage on no-path errors.
5. Add the exact-path option to the existing FR-5 preview and approval workflow, with regression tests for constraints and zero writes before approval.
6. Update the README and offline smoke check. Test the actual Python worker and both MCP transports.
7. Run the old tests too, then write what actually passed in a separate Stage 10 review note.

## Things to test

- Empty, overlong, identical and punctuation/case-equivalent topics; invalid language, extra fields and invalid step limits.
- A one-video bridge, a longer chain, equal-length ID ties, cycles and disconnected topics.
- At most 100 unique candidates and four total pages, duplicate IDs, malformed IDs and looping pages.
- Public/non-live checks, missing metadata, unknown/zero duration and requested language rules.
- Positive evidence for every neighbour and endpoint link, known total duration and repeatable output.
- No-path errors with coverage, worker/provider errors and quota/cache reporting.
- Metadata instructions cannot approve or change a path. Saving needs FR-5 constraints and the real user approval.
- Exact order is preserved when saving; invalid or changed links cannot be quietly skipped.

Live YouTube and container tests should be reported separately from offline tests. I wont claim they passed just because fixtures worked.
