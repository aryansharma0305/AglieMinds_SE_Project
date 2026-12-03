# Stage 3 - FR-3 review

I added `recommend_videos` based on [[stage-3-plan]]. It uses the chosen likes, subscriptions and owned playlists, gives each source an equal say, and explains the suggestions. It follows the SRS limits, checks playlist ownership and leaves out videos already found in likes or selected playlists.

I tested missing data, duplicate videos, page limits, private playlist metadata, topic and language filters, expired access and provider failures. I also checked the tool through MCP with the real Python worker and sample account data.

Checks passed: 144 TypeScript tests, 12 Python tests, typecheck, build and the offline smoke check. The Node dependency audit found no vulnerabilities. An independent review found five issues around private IDs, error messages, paging and YouTube API rules; I added regression tests and fixed them.

Live mode needs an existing Google OAuth access token. I have not tested a real account yet. The full login, token refresh and disconnect flow still belongs to FR-6. One small reporting limit remains: `used` counts records with text, even if the scorer later drops text made up only of common words.
