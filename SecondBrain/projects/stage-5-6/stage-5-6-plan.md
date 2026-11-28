# Stage 5-6 plan

Now its my turn to do FR-5 (playlist creation) and FR-6 (login). I am doing both together in one stage because they are very connected, FR-5 cant really work without FR-6. You cant create a playlist on someones youtube if they are not logged in.

**Order I am going with**

1. FR-6 login first. Right now Jos is using a `YOUTUBE_ACCESS_TOKEN` from env for FR-3 and FR-4, which is just a temporary hack. Once login works, that env token can be removed and FR-3, FR-4 will also use real login.
2. Then FR-5 propose part only (no writing to youtube). This is safe to test because nothing changes on the account.
3. Then the approval page.
4. Last the actual create on youtube, and resume if it fails in between.

I am keeping the write part last on purpose. If I mess up something there, it makes real playlists on a real account, so I want everything else stable first.

**Things I am using from others**
- `YouTubeAccountProvider` from Jos already takes a function which gives the access token, so I just need to plug my token manager there. Nice, no need to change his code much.
- FR-1 search and python scoring for picking playlist videos.
- Quota (FR-8) is with Jos and not done yet, so I will use a dummy quota gate for now. Playlist writes are costly (50 units each insert) so this has to be connected properly later.

**Storage**
SRS says proposals, approvals and operations go in MongoDB. Mongo is not setup in our project yet. So first I will make an in memory store behind an interface, and swap to mongo later. Same trick we used for youtube with fixtures.

My detailed thinking is in [[fr6-login-thoughts]] and [[fr5-playlist-thoughts]]. Overall split is in [[stage-1-plan]].
