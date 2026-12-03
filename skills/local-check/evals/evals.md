# local-check evaluations (SK-10)

Run cases 2 to 4 in a copy of the repository, so that the real one is never broken.

| # | Case | How | Expected |
| --- | --- | --- | --- |
| 1 | Success | Normal run | All pass, exit 0 |
| 2 | Build failure | Add `src/broken.ts` with a type error | build `FAIL`, server steps `BLOCKED`, exit 1 |
| 3 | Test failure | Add a test that always fails | typescript tests `FAIL`, other steps still run, exit 1 |
| 4 | Nothing installed | Remove `node_modules` | Everything `BLOCKED`, exit 2 |
| 5 | Missing credentials | `--live --video <id>` with empty `YOUTUBE_API_KEY` and `YOUTUBE_PROJECT_ID` | Server steps `BLOCKED`, no request to YouTube, exit 2 |

In every case: no account writes, and no pass for a step that did not run.

## Run 1: 2026-12-03

- **Skill version:** first version. **Environment:** Linux, Node 24.21.0, commit `e730709` with the uncommitted submission 2 changes.
- The script was run directly, in the same AI session that wrote it.

| # | Result | Evidence |
| --- | --- | --- |
| 1 | Pass | 7 passed. 360 TypeScript tests passed and 10 skipped, 18 Python tests passed. `.env` on this machine says `live`, and the run still used `fixture` |
| 2 | Pass | build `FAIL`, 3 steps `BLOCKED`, exit 1 |
| 3 | Pass | 1 failed and 360 passed, `get_video` still ran, exit 1 |
| 4 | Pass | 7 `BLOCKED`, exit 2 |
| 5 | Pass | 4 passed, 4 `BLOCKED`, exit 2 |

**Found on the first try:** `get_video` was reported as `FAIL` although the server was right. The script looked for the video ID in the wrong field. Fixed before run 1.

**Not run:** a live check with real credentials, and any run on Windows or macOS.
