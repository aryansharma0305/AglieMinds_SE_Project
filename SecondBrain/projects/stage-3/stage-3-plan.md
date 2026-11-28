# Stage 3 - Jos's FR-3 plan

I will complete FR-3 from the SRS so I can suggest videos based on what the user likes. I will first make sure account login works, then use their chosen sources: liked videos, subscriptions and selected playlists. This builds on my earlier plan in [[jos-samuel]].

I will check up to 200 liked videos, 100 subscriptions, five playlists with 100 entries each, and 100 possible recommendations. I will give each source with data an equal say after putting its details into a common format. I will count repeated videos only once within each source and show any missing data or limits reached.

I will rank videos by how well they match the user's interests, topic and language. I will remove duplicates and videos already found in their likes or selected playlists. Videos from subscribed channels can still appear. Each result will explain which sources helped suggest it.

If none of the chosen sources has data, I will return `INSUFFICIENT_DATA` and ask for a topic or starting video. I will test these cases with sample data before trying a real account.
