import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { buildServer } from "../src/mcp/server.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { TopicPathService } from "../src/services/topicPath.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";
import { loadEnv } from "../src/config/env.js";

const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
const provider = new FixtureProvider({ videos: [{ id: "vid00000001", snippet: { title: "alpha omega", liveBroadcastContent: "none", defaultLanguage: "en" }, status: { privacyStatus: "public" }, contentDetails: { duration: "PT1M" } }] });
const server = buildServer(new DiscoveryService(new CatalogService(provider), worker, 1), undefined, undefined, undefined, { topicPaths: new TopicPathService(provider, worker, 2) });
const client = new Client({ name: "fr10-test", version: "1" });
const body = (r: unknown) => JSON.parse(((r as CallToolResult).content[0] as { text: string }).text);
beforeAll(async () => { await worker.start(); const [c, s] = InMemoryTransport.createLinkedPair(); await server.connect(s); await client.connect(c); }, 15000);
afterAll(async () => { await client.close(); await server.close(); worker.stop(); });

describe("FR-10 MCP contract", () => {
  it("discovers a strict read-only tool with no saving or approval argument", async () => {
    const t = (await client.listTools()).tools.find(t => t.name === "connect_topics");
    expect(t).toBeDefined();
    expect(t!.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(t!.inputSchema.additionalProperties).toBe(false);
    expect(t!.inputSchema.properties).not.toHaveProperty("confirmed");
  });
  it("returns endpoint evidence and the common quota/cache envelope without login", async () => {
    const r = await client.callTool({ name: "connect_topics", arguments: { topic_a: "alpha", topic_b: "omega" } });
    expect(r.isError).not.toBe(true);
    expect(body(r)).toMatchObject({ schema_version: "1.0", status: "ok", data: { total_duration_seconds: 60 }, cache: { stale: false }, quota: { consumed: { general: 0, search: 0 } } });
    expect(body(r).data.links).toHaveLength(2);
    expect(body(r).coverage.max_steps).toBe(5);
  });
  it("returns NO_TOPIC_PATH with real coverage and a non-retryable error", async () => {
    const r = await client.callTool({ name: "connect_topics", arguments: { topic_a: "alpha", topic_b: "astronomy" } });
    expect(r.isError).toBe(true);
    expect(body(r)).toMatchObject({ data: null, error: { code: "NO_TOPIC_PATH", retryable: false }, coverage: { complete: false, candidates_considered: 1, returned: 0 } });
    expect(body(r).warnings.length).toBeGreaterThan(0);
  });
  it.each([{}, { topic_a: "alpha", topic_b: "alpha!!!" }, { topic_a: "alpha", topic_b: "omega", confirmed: true }, { topic_a: "alpha", topic_b: "omega", max_steps: 11 }, { topic_a: "a".repeat(501), topic_b: "omega" }])("rejects invalid inputs %j", async args => {
    expect((await client.callTool({ name: "connect_topics", arguments: args })).isError).toBe(true);
  });
});
