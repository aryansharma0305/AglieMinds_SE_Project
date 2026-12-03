# FR-5 playlist - my thoughts

Part of [[stage-5-6-plan]].

This is the only feature where our server actually changes something on users youtube, so I have to be very careful. Main rule - **AI should never be able to create a playlist by itself, the user has to click approve.**

**The flow in simple words**

propose -> show preview -> user approves on a local page -> create on youtube

**1. Propose (`propose_playlist`)**
User gives topic, total time, max length of one video, and language. Optional min time, max items (upto 25), title, description.
- Search videos using FR-1 search and score them with python.
- Keep only good videos: public, not live, known duration, correct language, duration <= max length.
- Go in order of highest score and keep adding a video if it still fits in total time. This is greedy, it wont give the perfect best combination, and SRS also says we should not claim that.
- If nothing fits or total is less than min time -> `NO_FEASIBLE_PLAYLIST`. We dont relax users limits by ourself.
- Save the proposal with an id, revision number and a fingerprint (hash of everything in it). Expires in 10 min.

**2. Approval page (`request_playlist_confirmation`)**
Opens a page on localhost which shows everything - title, privacy, all videos with durations, total. Two buttons Approve and Cancel.
- approve only with a POST and csrf token. Just opening the page or a GET request should never approve.
- approval is saved on server and tied to that exact revision + fingerprint. If anything changes, old approval is useless.
- the AI never gets any approval secret, so it cant fake it.

**3. Create (`create_playlist`)**
Before writing, check everything again - still logged in with curate scope, approval valid and not expired, videos still available, quota enough. Then:
- `playlists.insert` to make the playlist (private by default)
- `playlistItems.insert` for each video in approved order
- then read it back to verify everything went correct

**Idempotency key** - if the AI sends same create request twice (network retry etc) we should not make 2 playlists. So save the operation with this key before writing. Same key again = return the old result.

**If it fails in between**
Say 6 out of 10 videos got added and then quota finished. We save exactly what happened. Then `propose_playlist_resume` shows what is missing, and `resume_playlist` adds only the missing ones after approval again. `get_operation_status` tells the progress.

**Testing plan**
I will write negative tests first - no approval, expired approval, changed proposal, fake approval, wrong account. In all these cases youtube should get zero write calls. Only after these pass I will write the real create code.

**Doubts**
- after `playlistItems.insert`, is the response enough to check the order or do I need one more list call (costs quota)?
- local page and login callback both need a small web server. I will make one server for both.
