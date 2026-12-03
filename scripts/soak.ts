/**
 * NFR-REL-01 mixed-load test: 60 minutes of concurrent HTTP sessions against the real server and scoring worker in
 * fixture mode (no network, no real account). Fails on any server or worker crash, unhandled error or wrong result.
 * Usage: npm run test:soak        SOAK_MINUTES=2 npm run test:soak   (short trial run, not the full requirement)
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const MINUTES = Number(process.env.SOAK_MINUTES ?? 60);
const CLIENTS = Number(process.env.SOAK_CLIENTS ?? 6);
assert(MINUTES > 0 && Number.isInteger(CLIENTS) && CLIENTS > 0, "SOAK_MINUTES and SOAK_CLIENTS must be positive numbers");
const QUIZ = JSON.parse(readFileSync("fixtures/quiz/python-basics.json", "utf8"));

const allocator = createServer();
await new Promise<void>((ok, fail) => { allocator.once("error", fail); allocator.listen(0, "127.0.0.1", ok); });
const port = (allocator.address() as { port: number }).port;
await new Promise((ok) => allocator.close(ok));

let failure: Error | null = null;
const fail = (message: string) => { failure ??= new Error(message); };
let ready = false;
let stopping = false;
const child = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
  stdio: ["ignore", "ignore", "pipe"],
  env: { ...process.env, YOUTUBE_PROVIDER: "fixture", MCP_TRANSPORT: "http", MCP_HTTP_HOST: "127.0.0.1", MCP_HTTP_PORT: String(port), LOCAL_WEB_PORT: "0",
    AUTO_OPEN_BROWSER: "false", CREDENTIAL_STORE: "memory", LOG_LEVEL: "info", LOG_DIR: "off", LOG_STDERR: "true" },
});
const exited = new Promise<number | null>((ok) => child.once("exit", (code, signal) => { if (!stopping) fail(`server exited (code ${code}, signal ${signal})`); ok(code); }));
child.once("error", (err) => fail(`server did not start: ${err.message}`));
createInterface({ input: child.stderr }).on("line", (line) => {
  let entry: { level?: string; msg?: string };
  // Anything that is not a log line is a crash report or a runtime warning.
  try { entry = JSON.parse(line); } catch { if (!stopping) fail(`unexpected server output: ${line.slice(0, 300)}`); return; }
  if (entry.msg === "mcp server ready") ready = true;
  if (!stopping && (entry.level === "error" || entry.msg === "scoring worker exited")) fail(`server log: ${line.slice(0, 600)}`);
});

const calls: Record<string, number> = {};
type Body = { status: string; data: any; error: { code: string } | null }; // Tool data differs per tool.

class Session {
  private constructor(private client: Client, private transport: StreamableHTTPClientTransport) {}
  static async open() {
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
    const client = new Client({ name: "soak", version: "1" });
    await client.connect(transport);
    return new Session(client, transport);
  }
  async close() { await this.transport.terminateSession(); await this.client.close(); }
  /** Every call must succeed, or fail with exactly the expected error. */
  async call(name: string, args: Record<string, unknown> = {}, expected?: string) {
    const r = await this.client.callTool({ name, arguments: args });
    const body = JSON.parse((r.content as { text: string }[])[0]!.text) as Body;
    assert.equal(body.error?.code, expected, `${name} returned ${body.error?.code ?? "ok"}, expected ${expected ?? "ok"}`);
    calls[name] = (calls[name] ?? 0) + 1;
    return body.data;
  }
}

async function signIn(s: Session) {
  const start = await s.call("start_authorisation", { access_mode: "curate" });
  const html = await (await fetch(start.consent_url)).text();
  const link = /class="button primary" href="([^"]+)"/.exec(html)![1]!.replace(/&amp;/g, "&");
  assert.equal((await fetch(link)).status, 200);
  assert.equal((await s.call("get_account_status")).write_ready, true);
}

let sequence = 0;
const scenarios: ((s: Session) => Promise<unknown>)[] = [
  (s) => s.call("get_video", { video_ref: "vid008AAAAA" }),
  (s) => s.call("get_video", { video_ref: "https://evil.example.com/watch?v=vid001AAAAA" }, "INVALID_INPUT"),
  (s) => s.call("find_similar_videos", { video_ref: "vid008AAAAA", limit: 5, language: "en" }),
  (s) => s.call("find_similar_channels", { channel_ref: "@pyacademy", limit: 5 }),
  (s) => s.call("recommend_videos", { sources: ["likes", "subscriptions", "playlists"], language: "en", limit: 5 }),
  (s) => s.call("analyze_engagement", { sources: ["likes", "subscriptions", "playlists"] }),
  (s) => s.call("compare_learning_sources", { source_a: { kind: "video", ref: "vid001AAAAA" }, source_b: { kind: "playlist", ref: "PLfixturepublic" } }),
  (s) => s.call("connect_topics", { topic_a: "python", topic_b: "functions", language: "en", max_steps: 5 }),
  (s) => s.call("connect_topics", { topic_a: "python", topic_b: "unconnectedfixturetopic" }, "NO_TOPIC_PATH"),
  async (s) => {
    const { material_id } = await s.call("prepare_quiz", { source: QUIZ.source, materials: QUIZ.materials, question_count: 10 });
    assert.equal((await s.call("validate_quiz", { material_id, questions: QUIZ.questions })).answer_key.length, 10);
    await s.call("delete_quiz", { material_id });
  },
  async (s) => {
    const { proposal } = await s.call("propose_playlist", { topic: "python programming", total_duration_seconds: 3600, max_video_duration_seconds: 1200, language: "en" });
    const ids = { proposal_id: proposal.proposal_id, revision: 1 };
    const key = { ...ids, idempotency_key: `soak-${process.pid}-${++sequence}` };
    await s.call("create_playlist", key, "APPROVAL_REQUIRED");
    const url: string = (await s.call("request_playlist_confirmation", ids)).approval_page_url;
    const page = await fetch(url);
    const csrf = /name="csrf" value="([^"]+)"/.exec(await page.text())![1]!;
    const approved = await fetch(url, { method: "POST", body: `csrf=${csrf}&action=approve`, headers: {
      "content-type": "application/x-www-form-urlencoded", origin: new URL(url).origin, cookie: page.headers.get("set-cookie")!.split(";")[0]! } });
    assert.equal(approved.status, 200);
    // Two identical requests at once must still make one playlist.
    const [a, b] = await Promise.all([s.call("create_playlist", key), s.call("create_playlist", key)]);
    assert.equal(a.operation.operation_id, b.operation.operation_id);
    const { operation } = await s.call("get_operation_status", { operation_id: a.operation.operation_id });
    assert.equal(operation.state, "completed");
    assert.equal(operation.added_count, proposal.items.length);
  },
];

async function worker(index: number, until: number) {
  let s = await Session.open();
  for (let i = index; Date.now() < until && !failure; i++) {
    await scenarios[i % scenarios.length]!(s);
    if (i % 100 === 99) { await s.close(); s = await Session.open(); } // Sessions come and go.
    await sleep(50 + Math.random() * 200);
  }
  await s.close();
}

try {
  for (const limit = Date.now() + 30_000; !ready && !failure; await sleep(100)) if (Date.now() > limit) fail("server was not ready after 30 s");
  if (failure) throw failure;
  const first = await Session.open();
  await signIn(first);
  const started = Date.now();
  const progress = setInterval(() => console.log(`${Math.round((Date.now() - started) / 60_000)}/${MINUTES} min, ${Object.values(calls).reduce((a, b) => a + b, 0)} calls`), 60_000);
  try {
    await Promise.all(Array.from({ length: CLIENTS }, (_, i) => worker(i * 2, started + MINUTES * 60_000).catch((err) => fail(`client ${i}: ${err instanceof Error ? err.message : String(err)}`))));
  } finally { clearInterval(progress); }
  if (failure) throw failure;
  await first.call("disconnect_account");
  await first.close();
  await sleep(500); // Let log lines of the last calls arrive.
  if (failure) throw failure;
  stopping = true;
  child.kill("SIGTERM");
  const code = await Promise.race([exited, sleep(15_000, "timeout" as const)]);
  assert.equal(code, 0, `server did not stop cleanly (${code})`);
  console.log(`soak passed: ${MINUTES} min, ${CLIENTS} clients, no crash or unexpected error\n${JSON.stringify(calls, null, 2)}`);
} catch (err) {
  // A server crash explains the request failures that follow it, so it is reported first.
  console.error(`soak FAILED: ${(failure ?? (err as Error)).message}`);
  process.exitCode = 1;
} finally {
  stopping = true;
  if (child.exitCode === null) child.kill("SIGKILL");
}
