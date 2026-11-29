import { afterAll, beforeAll, expect, it } from "vitest";
import { createServer } from "node:net";
import type { Server } from "node:http";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { startHttpServer } from "../src/mcp/http.js";
import { buildServer } from "../src/mcp/server.js";
import { loadEnv } from "../src/config/env.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { CatalogService } from "../src/services/catalog.js";
import { ComparisonService } from "../src/services/comparison.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";

const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
const provider = new FixtureProvider("fixtures/youtube.json");
const discovery = new DiscoveryService(new CatalogService(provider), worker, 1);
const comparison = new ComparisonService(provider, worker);
const client = new Client({ name: "fr9-http-test", version: "1" });
let http: Server | undefined;
beforeAll(async () => {
  await worker.start();
  // Select an unused port before creating the HTTP server, whose host allowlist uses its configured port.
  const allocator = createServer();
  await new Promise<void>((ok, fail) => { allocator.once("error", fail); allocator.listen(0, "127.0.0.1", ok); });
  const port = (allocator.address() as { port: number }).port;
  await new Promise<void>((ok, fail) => allocator.close(error => error ? fail(error) : ok()));
  http = await startHttpServer(() => buildServer(discovery, undefined, undefined, undefined, { comparison }), "127.0.0.1", port);
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
}, 15000);
afterAll(async () => { await client.close(); if (http) await new Promise<void>((ok, fail) => http!.close(error => error ? fail(error) : ok())); worker.stop(); });

it("discovers and calls FR-9 through real Streamable HTTP without login", async () => {
  expect((await client.listTools()).tools.some(t => t.name === "compare_learning_sources")).toBe(true);
  const result = await client.callTool({ name: "compare_learning_sources", arguments: { source_a: { kind: "video", ref: "vid001AAAAA" }, source_b: { kind: "playlist", ref: "PLfixturepublic" } } });
  expect(result.isError).not.toBe(true);
  const body = JSON.parse(((result as CallToolResult).content[0] as { text: string }).text);
  expect(body.data.shared_video_ids).toEqual(["vid001AAAAA"]);
  expect(body.coverage.source_b).toMatchObject({ fetched: 4, duplicates: 1, unavailable: 1 });
  expect(body.data.topic_comparison.score).toBeGreaterThan(0);
});
