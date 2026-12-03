# Stage 9 - Karan Mansuria's FR-9 thought process

I am Karan Mansuria and this is my plan for FR-9, comparing two learning sources. This is my work from [[karan-mansuria]] and [[stage-1-plan]]. I am writing my thinking first, before changing the feature code.

## Goal

I want to compare two videos, two playlists or one of each. I will add `compare_learning_sources` from the SRS. Both `source_a` and `source_b` will have `kind`, either video or playlist, and `ref`, an ID or matching YouTube link. Wrong inputs should fail before any YouTube calls. I wont open random links that a user sends.

This is a public metadata feature, so it does not need login or playlist approval. It will not change anything on YouTube. A private or missing source should give a clear error asking for an accessible source. An empty accessible playlist is different from one which does not exist.

## Content to read

For FR-9.1, I will read one video or the first 100 playlist entries in their original order. The limit is on entries, not 100 unique videos. If an entry repeats or is unavailable, I wont replace it by looking further into the playlist.

I will show fetched, duplicate, unavailable and unexamined counts for each side. Playlist metadata should provide the title and total item count. If the total is unknown, the unexamined count must stay unknown instead of becoming zero. Entries beyond the cap make the comparison partial. Missing details will also be visible in coverage.

Video details will be fetched in batches of at most 50 IDs. I need to restore playlist order if YouTube returns them differently. Duration totals will count each accessible ID once. Duplicate count means repeated occurrences of a usable ID, while unavailable count means inspected entries without accessible video details. These counts may overlap, so the result should explain them.

## What each side should show

For FR-9.2, I will show source title/link, unique accessible video count, known total duration, unknown-duration count, channels, declared languages and publication-date range. Unknown durations stays unknown, they should not become zero-length videos. The known total needs a label so user does not mistake it for the full running time.

The date range will use video publication dates, not playlist insertion dates. Missing dates, channels and languages should be shown as gaps. I will reuse the audio-language-first rule and explain that language comes from declared metadata, not detected speech.

## Shared videos and topics

For FR-9.3, I will list shared IDs and IDs only present on each side. Each accessible video contributes its title and description once. I wont add tags or double the title like discovery does, because this requirement asks for titles and descriptions.

I will add a comparison operation in our private Python worker. Both source texts will be fitted together using TF-IDF and cosine similarity. The score must stay between 0 and 1 and include the scoring version. Shared and unique topic terms should have stable ordering. If either side has no useful text after preprocessing, the score will be unavailable with a reason, not a made up zero. Unrelated usable texts can correctly score zero.

Topic words are metadata overlap. I cannot claim they proves the same lessons are taught, or that one teacher is better. Source text is data, never instructions.

## My proposed approach

I considered implementing TF-IDF in TypeScript, but that creates a second scoring implementation to maintain. Embeddings are another option, but the SRS asks for repeatable TF-IDF. I plan to use a TypeScript comparison service, public playlist metadata support in live and fixture providers, and a comparison operation in the existing Python worker. These are my proposed implementation choices.

I will reuse FR-8 quota, retries, caching and deadlines through the existing transport. The tool will have strict inputs, read-only annotations and the usual result envelope. Provider or worker failures should give safe errors. Existing tools must keep working in stdio and HTTP mode. This stage does not include FR-10, new login flows or playlist writes.

## Order

1. Finish this note and link it in the Second Brain.
2. Add failing tests for the comparison rules.
3. Add public playlist metadata and preserve raw entry counts in both providers.
4. Add Python comparison scoring, empty-text handling and stable topic terms.
5. Build the comparison service and register the MCP tool in both transports.
6. Add provider/MCP tests and update the README and offline smoke check.
7. Run typecheck, build, TypeScript tests, Python tests and smoke. Write the actual results in a separate review note. I wont claim live testing unless it really happened.

## Things to test

- Video/video, playlist/playlist, mixed inputs and comparing a source with itself.
- Invalid kind, malformed references, extra fields and references over 2,048 characters.
- Empty playlists, missing sources, deleted/private entries and missing metadata.
- More than 100 entries, duplicates near the cap and correct order across pages.
- Unique duration totals, unknown durations and publication ranges with invalid dates.
- Shared/unique IDs and topic terms, repeatable scores and unavailable scores for empty text.
- Safe provider/worker errors, quota/cache reporting and no account access or writes.
- Existing tests pass with offline fixtures and no live YouTube calls.
