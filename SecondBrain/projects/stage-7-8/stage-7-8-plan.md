# Stage 7-8 - Jos's FR-7 and FR-8 plan

I will complete FR-7 and FR-8 from the SRS, building on [[stage-5-6-plan]].

For FR-7, I will make tool inputs, limits and possible changes clear. I will reject bad inputs and wrong-account requests before calling YouTube. Private records will belong to the connected account and become unavailable after disconnect. Failed requests should not break account status or the server, and logs will stay separate from tool replies.

For FR-8, I will replace the temporary quota check with Redis checks for both daily allowances together: 8,000 general units and 80 searches by default, with at most five requests per second across the project. Attempts, retries and extra pages will use budget; cache hits will not. I will show what was spent, released and left.

I will save counters and record planned calls in MongoDB before contacting YouTube. Uncertain quota records will stop calls until safely rebuilt. Limits will reset at Pacific midnight, handling clock changes. Reads will get at most two delayed retries within budget and time limits; quota and missing-channel signup errors will not retry automatically.

I will cache public data for at most 24 hours and account data for 15 minutes, label stale data and recheck fresh details before playlist writes. Errors will explain how to recover. I will test account isolation, limits and failures with sample data first.
