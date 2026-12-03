---
name: local-check
description: Check that this project works on the current machine. Builds it, runs the TypeScript and Python tests, starts the local MCP server, calls the read-only get_video tool, stops the server, and reports pass, fail or blocked for each step. Use when asked to run local-check, verify a setup or checkout, or confirm the project works before a demo, PR or submission.
---

# local-check

Requirements: SK-09, SK-10, FR-7, DC-04, NFR-SEC-01.
Note this skill follows: [testing-and-verification](../../brain/areas/testing-and-verification.md).

## Inputs
- None for the normal offline check.
- `--live` with `--video <id or URL>`: only for the live demonstration, and only when the user asks for it. `get_video` then makes one real YouTube read.

## Prerequisites
- Node 22 or newer, `npm install` done, and Python packages in `.venv` (see "Running Locally" in `README.md`).
- Offline mode needs no keys, account, Redis, MongoDB or Docker.
- Live mode needs `YOUTUBE_API_KEY` and `YOUTUBE_PROJECT_ID` in `.env`, and Redis and MongoDB running. Ask the user to start the containers. Do not start them yourself.

## Steps
1. From the repository root run:
   ```bash
   node skills/local-check/scripts/local-check.mjs
   ```
   Allow up to 10 minutes. It always goes through every step, and marks a step that cannot run as `BLOCKED`.

   | Step | Passes when |
   | --- | --- |
   | prerequisites | Node version, `node_modules` and the Python worker packages are there. In live mode, the settings too |
   | build | `npm run build` exits 0 |
   | typescript tests | `npm test` exits 0 |
   | python tests | `npm run test:py` exits 0 |
   | start server | The built server accepts an MCP connection on a free loopback port and lists `get_video` |
   | get_video | The reply has status `ok` and the requested video ID |
   | stop server | The process the script started has exited |

2. Read the table and the `RESULT` line. Exit code 0 means all passed, 1 means something failed, 2 means nothing failed but something was blocked.
3. For a failure, read the last lines the script printed and look for the cause. Do not change code or tests to make the check pass unless the user asks for a fix.

## Output
Give the user the script's table as it is, the mode (`fixture` or `live`), and the commit it printed. Then add one line for each `FAIL` or `BLOCKED` with the likely cause and the next action.

Never report a pass for a step that did not run. Say how many tests were skipped, because the Redis and MongoDB tests are always skipped here.

## Safety
- The script sets fixture mode itself, even if `.env` says `live`. It also keeps credentials in memory and never opens a browser.
- The only MCP tool it calls is `get_video`, which is read-only. Do not add login, approval or playlist calls.
- It stops only the process it started. Do not kill other processes that use a port.
- Never print values from `.env`.

## If something fails
| Result | Do this |
| --- | --- |
| prerequisites `BLOCKED` | Run the install commands from `README.md` after telling the user, then run the check again |
| build `FAIL` | Report the first TypeScript error. The server steps are blocked, because an old `dist/` would prove nothing |
| tests `FAIL` | Report the failing test names. The server steps still run and are reported separately |
| get_video `FAIL` in live mode | Report the error code. `QUOTA_UNCERTAIN` or `CONFIGURATION_REQUIRED` usually means Redis, MongoDB or a setting |

## Evaluations
Cases and results: [evals/evals.md](evals/evals.md).
