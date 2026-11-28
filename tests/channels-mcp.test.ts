import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer, FindSimilarChannelsInput } from "../src/mcp/server.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { ChannelDiscoveryService } from "../src/services/channels.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";
import { loadEnv } from "../src/config/env.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

const body = (r: CallToolResult) => JSON.parse((r.content[0] as { text: string }).text);

describe("FR-2 MCP input contract", () => {
  it("defaults to ten results and accepts up to 25", () => {
    expect(FindSimilarChannelsInput.parse({ channel_ref: " @pyacademy " })).toEqual({ channel_ref: "@pyacademy", limit: 10 });
    expect(FindSimilarChannelsInput.parse({ channel_ref: "@pyacademy", limit: 25 }).limit).toBe(25);
  });
  it.each([{}, { channel_ref: " " }, { channel_ref: "x".repeat(2049) }, { channel_ref: "@pyacademy", limit: 0 }, { channel_ref: "@pyacademy", limit: 26 }, { channel_ref: "@pyacademy", limit: 1.5 }, { channel_ref: "@pyacademy", language: "en" }])(
    "rejects invalid input/unknown fields %j", (args) => expect(FindSimilarChannelsInput.safeParse(args).success).toBe(false),
  );
});

describe("FR-2 through MCP with real Python scoring and offline fixtures", () => {
  const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
  const provider = new FixtureProvider("fixtures/youtube.json");
  const channels = new ChannelDiscoveryService(provider, worker, 4);
  const server = buildServer(new DiscoveryService(new CatalogService(provider), worker, 4), channels);
  const client = new Client({ name: "fr2-test", version: "1" });

  beforeAll(async () => {
    await worker.start();
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  }, 15000);
  afterAll(async () => { await client.close(); await server.close(); worker.stop(); });

  it("lists the new tool alongside FR-1 with a strict bounded schema", async () => {
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(["find_similar_videos", "find_similar_channels"]));
    const tool = tools.find((t) => t.name === "find_similar_channels")!;
    expect(tool.annotations?.readOnlyHint).toBe(true);
    expect(tool.inputSchema.additionalProperties).toBe(false);
    expect(tool.inputSchema.required).toContain("channel_ref");
  });
  it("returns positive, repeatable and unique topic matches with evidence", async () => {
    const a = await client.callTool({ name: "find_similar_channels", arguments: { channel_ref: "@pyacademy", limit: 10 } });
    expect(a.isError).not.toBe(true);
    const first = body(a as CallToolResult);
    const second = body(await client.callTool({ name: "find_similar_channels", arguments: { channel_ref: "https://youtube.com/channel/UCfixturepyacademyxxxxxx", limit: 10 } }) as CallToolResult);
    expect(first).toMatchObject({ schema_version: "1.0", status: "ok", data: { seed: { channel_id: "UCfixturepyacademyxxxxxx" } } });
    expect(first.request_id).toBeTruthy();
    expect(first.retrieved_at).toBeTruthy();
    expect(first.data.results).toEqual(second.data.results);
    expect(first.data.results.length).toBeGreaterThan(0);
    expect(first.data.results.some((c: { channel_id: string }) => c.channel_id === "UCfixturecookcornerxxxxx")).toBe(false);
    const results = first.data.results as { channel_id: string; url: string; score: number; matched_terms: string[]; sample_size: number; missing_evidence: string[] }[];
    expect(new Set(results.map((c) => c.channel_id)).size).toBe(results.length);
    for (const c of results) {
      expect(c.score).toBeGreaterThan(0); expect(c.score).toBeLessThanOrEqual(1);
      expect(c.matched_terms.length).toBeGreaterThan(0);
      expect(c.url).toBe(`https://www.youtube.com/channel/${c.channel_id}`);
      expect(c.sample_size).toBeLessThanOrEqual(10);
      expect(Array.isArray(c.missing_evidence)).toBe(true);
    }
    expect(first.data.scoring_version).toMatchObject({ scoring: "tfidf-cosine-1.0" });
    expect(first.coverage.candidates_considered).toBeLessThanOrEqual(20);
    expect(first.coverage.search_pages).toBeLessThanOrEqual(4);
  });
  it("keeps unavailable and malformed errors different through MCP", async () => {
    for (const [ref, code] of [["bad", "INVALID_INPUT"], ["@missingchannel", "CHANNEL_UNAVAILABLE"]]) {
      const r = await client.callTool({ name: "find_similar_channels", arguments: { channel_ref: ref } });
      expect(r.isError).toBe(true);
      expect(body(r as CallToolResult).error).toMatchObject({ code, retryable: false });
    }
  });
  it("enforces unknown fields through tools/call", async () => {
    const r = await client.callTool({ name: "find_similar_channels", arguments: { channel_ref: "@pyacademy", extra: "bad" } });
    expect(r.isError).toBe(true);
  });
  it("still supports similar videos using the same worker", async () => {
    const r = await client.callTool({ name: "find_similar_videos", arguments: { video_ref: "vid008AAAAA", limit: 2 } });
    expect(r.isError).not.toBe(true);
    expect(body(r as CallToolResult).data.results.length).toBeGreaterThan(0);
  });
});
