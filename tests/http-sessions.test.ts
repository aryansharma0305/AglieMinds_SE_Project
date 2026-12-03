import { readFileSync } from "node:fs";
import { request, type Server } from "node:http";
import { createServer } from "node:net";
import { afterEach, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { startHttpServer, type HttpOptions } from "../src/mcp/http.js";
import { buildServer } from "../src/mcp/server.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { QuizService } from "../src/services/quiz.js";
import type { Scorer } from "../src/worker/scoringClient.js";

const FIXTURE = JSON.parse(readFileSync("fixtures/quiz/python-basics.json", "utf8"));
const unusedScorer = { version: null, ready: () => true, rank: async () => [], keywords: async () => [] } as Scorer;
const INIT = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "raw", version: "1" } } });
const PING = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" });
const open: { close(): Promise<unknown> }[] = [];
afterEach(async () => { for (const c of open.splice(0).reverse()) await c.close(); });

async function start(options: HttpOptions = {}) {
  const allocator = createServer();
  await new Promise<void>((ok) => allocator.listen(0, "127.0.0.1", ok));
  const port = (allocator.address() as { port: number }).port;
  await new Promise((ok) => allocator.close(ok));
  const provider = new FixtureProvider("fixtures/youtube.json");
  const quiz = new QuizService(provider, { currentChannelId: async () => null });
  const discovery = new DiscoveryService(new CatalogService(provider), unusedScorer, 1);
  const ended: string[] = [];
  const http: Server = await startHttpServer((session) => buildServer(discovery, undefined, undefined, undefined, { quiz, quizSession: session }), "127.0.0.1", port,
    { ...options, onSessionEnd: (s) => { ended.push(s); quiz.forgetSession(s); } });
  open.push({ close: () => new Promise((ok) => { http.close(ok); http.closeAllConnections(); }) });

  const connect = async () => {
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
    const client = new Client({ name: "session-test", version: "1" });
    await client.connect(transport);
    open.push(client);
    const call = async (name: string, args: Record<string, unknown>) => JSON.parse(((await client.callTool({ name, arguments: args }) as CallToolResult).content[0] as { text: string }).text);
    return { transport, call, prepare: async () => (await call("prepare_quiz", { source: FIXTURE.source, materials: FIXTURE.materials, question_count: 10 })).data.material_id as string };
  };
  /** Plain HTTP, because fetch cannot set the Host header. */
  const raw = (method: string, body?: string, headers: Record<string, string> = {}) => new Promise<{ status: number; session?: string }>((ok, fail) => {
    const req = request({ host: "127.0.0.1", port, path: "/mcp", method, headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers } }, (res) => {
      res.resume();
      res.once("end", () => ok({ status: res.statusCode!, session: res.headers["mcp-session-id"] as string | undefined }));
    });
    req.once("error", fail);
    req.end(body);
  });
  return { connect, raw, ended, quiz };
}

it("one HTTP session cannot validate or delete another session's quiz (NFR-SEC-02)", async () => {
  const s = await start();
  const [owner, other] = [await s.connect(), await s.connect()];
  expect(owner.transport.sessionId).toBeTruthy();
  expect(other.transport.sessionId).not.toBe(owner.transport.sessionId);
  const material_id = await owner.prepare();
  expect((await other.call("validate_quiz", { material_id, questions: FIXTURE.questions })).error.code).toBe("NOT_FOUND");
  await other.call("delete_quiz", { material_id });
  // Still there and still usable by its owner.
  expect((await owner.call("validate_quiz", { material_id, questions: FIXTURE.questions })).status).toBe("ok");
  expect((await owner.call("delete_quiz", { material_id })).data.deleted).toBe(true);
});

it("ending a session deletes its quizzes and closes the session", async () => {
  const s = await start();
  const [owner, other] = [await s.connect(), await s.connect()];
  const material_id = await owner.prepare();
  const kept = await other.prepare();
  const id = owner.transport.sessionId!;
  await owner.transport.terminateSession();
  expect(s.ended).toEqual([id]);
  expect((await s.raw("POST", PING, { "mcp-session-id": id })).status).toBe(404);
  // Not even the session's own ID reaches the material any more.
  await expect(s.quiz.delete(id, material_id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  expect((await other.call("delete_quiz", { material_id: kept })).data.deleted).toBe(true);
});

it("idle sessions expire, and activity keeps a session alive", async () => {
  let now = 1_000_000;
  const s = await start({ idleMs: 60_000, now: () => now });
  const a = (await s.raw("POST", INIT)).session!;
  const b = (await s.raw("POST", INIT)).session!;
  now += 40_000;
  expect((await s.raw("POST", PING, { "mcp-session-id": a })).status).toBe(200);
  now += 40_000;
  expect((await s.raw("POST", PING, { "mcp-session-id": a })).status).toBe(200);
  expect((await s.raw("POST", PING, { "mcp-session-id": b })).status).toBe(404);
  expect(s.ended).toEqual([b]);
});

it("at the limit, the session unused for longest makes room", async () => {
  let now = 1_000_000;
  const s = await start({ maxSessions: 2, now: () => now });
  const a = (await s.raw("POST", INIT)).session!;
  now += 1000;
  const b = (await s.raw("POST", INIT)).session!;
  now += 1000;
  expect((await s.raw("POST", INIT)).status).toBe(200);
  expect(s.ended).toEqual([a]);
  expect((await s.raw("POST", PING, { "mcp-session-id": b })).status).toBe(200);
});

it("refuses foreign Host headers, unknown sessions, requests without a session and other methods", async () => {
  const s = await start();
  const session = (await s.raw("POST", INIT)).session!;
  expect((await s.raw("POST", INIT, { host: "evil.example" })).status).toBe(403);
  expect((await s.raw("POST", PING, { host: "evil.example", "mcp-session-id": session })).status).toBe(403);
  expect((await s.raw("DELETE", undefined, { host: "evil.example", "mcp-session-id": session })).status).toBe(403);
  expect((await s.raw("POST", PING, { "mcp-session-id": "00000000-0000-4000-8000-000000000000" })).status).toBe(404);
  expect((await s.raw("POST", PING)).status).toBe(400);
  expect((await s.raw("DELETE")).status).toBe(400);
  expect((await s.raw("GET")).status).toBe(405);
  expect((await s.raw("POST", PING, { "mcp-session-id": session })).status).toBe(200);
});
