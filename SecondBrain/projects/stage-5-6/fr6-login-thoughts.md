# FR-6 login - my thoughts

Part of [[stage-5-6-plan]].

So basically user has to give our server permission to read (and sometimes edit) their youtube. Google does this with OAuth. I read about it and this is how I understood it:

1. User asks the AI to connect account, AI calls `start_authorisation`.
2. Our server opens google login page in the browser.
3. User logs in and says allow.
4. Google sends user back to our server on `http://127.0.0.1:<port>/callback` with a code.
5. Our server exchanges that code for tokens.

Two tokens come back. Access token works for around 1 hour, refresh token is used to get a new access token when it expires.

**Security things SRS wants (and why)**
- PKCE - we make a random secret, send its hash first and the actual secret later. So even if someone steals the code they cant use it.
- random `state` - so some other website cant send a fake callback to us. State is valid only 5 min and only once.
- read mode asks only `youtube.readonly`. Curate mode asks `youtube.force-ssl`, which is needed for making playlists. Dont ask for more than needed.

**Where to keep the tokens**
This was confusing for me. Refresh token is like a password so it cant go in code, logs or mongo directly. Plan is to keep it in the OS keychain (on linux its libsecret) and mongo only keeps a reference to it. Access token stays only in memory.

Still not sure how keychain will work when we run inside docker. Need to check with Karan since docker is with him.

**Refresh**
If access token expired, try refresh only once. If refresh also fails (user removed access, or 7 day expiry in google testing mode), clear everything and ask user to login again.

**Disconnect**
`disconnect_account` should revoke the token on google side, delete local token and account data, and cancel any pending playlist approvals. If google revoke fails we still delete locally and tell user the google link to remove access manually.

**Other tools**
- `get_account_status` - connected or not, which channel, read or curate mode.
- If the google account has no youtube channel, give `CHANNEL_REQUIRED`, because playlist cant be created without a channel.

**Doubts**
- Do I need a Google Cloud OAuth client of "Desktop" type? I think yes for loopback. Will make one in our cloud project.
- Testing without real google - I will fake the google token endpoint in tests, like we do with fixtures.
