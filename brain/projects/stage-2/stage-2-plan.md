# Stage 2

## Channel Semantics

For FR-2.1 I will accept a channel ID, an @handle, or the matching YouTube channel URL. I will use `channels.list` with `id` or `forHandle` to get the actual channel ID. I wont guess an ID from the name. Old custom `/c/` and `/user/` links are not supported in this first version; the error will ask for an ID or @handle.

A badly written reference and a correct reference which no longer exists are different problems. I need separate errors for these, so user knows what to change. A reference must not send the server to some random website.

## What text I will compare

For FR-2.2 I will make a profile from the channel title, description and upto 10 recent accessible uploads. The uploads playlist comes from `channels.list`, then I can use `playlistItems.list` and `videos.list`. This avoids spending search pages just for collecting uploads.

I am choosing to inspect the first 10 uploads playlist entries and use the accessible public videos from them. If some are deleted or private, sample can be smaller. I will show how many I looked at, how many I used, and what evidence is missing. I cannot say I checked the whole channel.

For discovery I will get words from the seed profile and use channel search. I will stop after 20 unique candidates or the configured page limit, never more than four search pages. The seed and repeated IDs will not count as candidates.

## Ranking

For FR-2.3 I will reuse the private Python TF-IDF worker. Each channel becomes one text document. I will sort positive scores from high to low, and same scores by channel ID. Subscriber numbers and view counts will not go into the text at all.

I considered using only the channel description, but some channels has hardly any description. Upload text should give better evidence. I also considered embeddings, but our SRS asks for TF-IDF and we already have that worker.

For FR-2.4 each result needs a channel link, score, matching words, sample size and missing evidence. If a channel has no useful text I will leave it out, not invent a score. If the seed itself has no usable text, I will ask for another channel. These scores are topic matches from metadata, not a claim that the teaching is good.

## Order

1. Finish this note before changing the feature code.
2. Add failing tests for references, limits, missing evidence and stable ranking.
3. Add provider methods for channels, channel search and uploads playlist entries, with offline fixtures too.
4. Build the profile and discovery service, then register `find_similar_channels` in MCP.
5. Test the actual Python worker and call the tool through MCP. Also run the old video tests so I dont break FR-1.
6. Update the README with inputs, examples, limits and errors.

## Things to check

- Equivalent ID and handle forms resolve to the same seed.
- Invalid references fail before any provider calls missing channels give `CHANNEL_UNAVAILABLE`.
- No more than 10 upload entries per profile, 20 candidates or four search pages.
- No seed, duplicate or zero-score channels in results; ties stay stable.
- Missing title, description, uploads playlist and unavailable videos are reported honestly.
- Provider and worker failures give errors, not made-up results.
- Fixtures run without a YouTube key or live calls.
