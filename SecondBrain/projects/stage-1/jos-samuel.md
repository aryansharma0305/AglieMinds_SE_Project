I am taking everything which needs the users google account. See [[stage-1-plan]] for full split.

FR-6 login first because FR-3, FR-4 and Karans FR-5 all need it. Plan is OAuth code flow with PKCE and a loopback callback on 127.0.0.1. State expires in 5 min. read mode = youtube.readonly, curate mode = youtube.force-ssl. Consent page will explain what we store and how to disconnect. Refresh token will go in the OS keychain (libsecret on linux), mongo only keeps a reference to it. Disconnect deletes everything local and also revokes on google side if possible.

FR-3 recommendations - likes, subscriptions and own playlists. Limits are 200 likes, 100 subs, 5 playlists x 100. Each source has equal weight. If nothing is there we return INSUFFICIENT_DATA and ask for topic, we should not call it personalised then. I need a profile ranking function from Aryans python worker for this.

FR-4 analysis is mostly simple maths on the fetched data - top channels/categories, duration bins, trends, comparing two periods. Main thing is we dont have watch history so we cant invent like dates or watch time. Zero baseline = percentage undefined.

FR-11 quiz - user gives transcript or notes, server stores it with hash. AI client makes the questions, our server only validates: 4 choices, one answer, and the quoted excerpt must exactly match the text. No calling any LLM from server.

I will also make the brain-ingest skill first so all of us can start adding research notes. My notes: OAuth native apps + PKCE, youtube scopes, keychain/keytar, mongo TTL indexes.

doubt - if we run inside docker how will node reach the host keychain?? need to sit with Karan on this.
