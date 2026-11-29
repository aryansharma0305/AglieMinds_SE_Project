# Stage 7-8 - FR-7 and FR-8 review

I completed the tool contracts and quota work from [[stage-7-8-plan]]. I added `get_video`, the `analyse_engagement` name, read-only resources and playlist guidance. Private previews, operations and snapshots belong to the connected account and are cleared on disconnect.

I replaced the temporary quota check with shared Redis limits and a MongoDB record before each planned call. Calls and retries use budget, cache hits are free, and unused budget is released. Public cache lasts up to 24 hours and account cache up to 15 minutes. Uncertain accounting stops live calls until recovery; uncertain writes are never replayed automatically.

The build, typecheck, 229 regular tests and nine real Redis/MongoDB integration tests passed. Review found issues around retries, timeouts, midnight and disconnect; I fixed them. GitHub CI also passed the Node, Python, smoke, quota integration and secret checks. I closed the remaining FR-8.7 logging gap by keeping the safe provider reason in every tool error log. I have not tested a real Google account. Live mode needs the services and project settings in the README.
