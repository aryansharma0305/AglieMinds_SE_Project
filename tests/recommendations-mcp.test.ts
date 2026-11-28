import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import * as mcp from "../src/mcp/server.js";
import { loadEnv } from "../src/config/env.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { RecommendationService } from "../src/services/recommendations.js";
import { ChannelDiscoveryService } from "../src/services/channels.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";

const body = (r: CallToolResult) => JSON.parse((r.content[0] as { text: string }).text);
describe("FR-3 tool input contract", () => {
  it("requires explicit source selection and normalises language", () => {
    expect(mcp.RecommendVideosInput.parse({ sources: ["likes"], language: "en-US" })).toEqual({ sources: ["likes"], language: "en", limit: 10 });
  });
  it.each([
    {}, { sources: [] }, { sources: ["history"] }, { sources: ["likes", "likes"] }, { sources: ["likes"], access_token: "forbidden" },
    { sources: ["likes"], playlist_ids: ["PL1"] }, { sources: ["playlists"], playlist_ids: [] },
    { sources: ["playlists"], playlist_ids: ["../foreign"] }, { sources: ["playlists"], playlist_ids: ["PL1", "PL1"] },
    { sources: ["playlists"], playlist_ids: ["PL1", "PL2", "PL3", "PL4", "PL5", "PL6"] },
    { sources: ["likes"], limit: 26 }, { sources: ["likes"], limit: 0 }, { sources: ["likes"], topic: " " }, { sources: ["likes"], language: "??" },
  ])("rejects unsafe, unknown or contradictory input %j", (input) => expect(mcp.RecommendVideosInput.safeParse(input).success).toBe(false));
});

describe("FR-3 through MCP with real scoring", () => {
  const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
  const provider = new FixtureProvider({ videos: [
    { id: "vid001AAAAA", snippet: { title: "python basics", defaultLanguage: "en" }, status: { privacyStatus: "public" } },
    { id: "vid002AAAAA", snippet: { title: "python functions", defaultLanguage: "en" }, status: { privacyStatus: "public" } },
    { id: "vid003AAAAA", snippet: { title: "python classes", defaultLanguage: "en" }, status: { privacyStatus: "public" } },
  ], account: { likedVideoIds: ["vid001AAAAA"], subscriptions: [{ id: "UC_fixture", snippet: { title: "python" } }], playlists: [{ id: "PL1" }], playlistItems: { PL1: ["vid002AAAAA"] } } });
  const server = mcp.buildServer(new DiscoveryService(new CatalogService(provider), worker, 4), new ChannelDiscoveryService(provider, worker, 4), new RecommendationService(provider, provider, worker, 4));
  const client = new Client({ name: "fr3-test", version: "1" });
  beforeAll(async () => {
    await worker.start();
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b); await client.connect(a);
  }, 20000);
  afterAll(async () => { await client.close(); await server.close(); worker.stop(); });

  it("registers a read-only strict tool alongside both existing discovery tools", async () => {
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name)).toEqual(["get_video", "find_similar_videos", "find_similar_channels", "recommend_videos"]);
    const tool = tools.find((t) => t.name === "recommend_videos")!;
    expect(tool.annotations?.readOnlyHint).toBe(true);
    expect(tool.inputSchema.additionalProperties).toBe(false);
  });
  it("returns repeatable, explained recommendations using only selected account data", async () => {
    const arguments_ = { sources: ["likes", "subscriptions", "playlists"], language: "en", limit: 5 };
    const a = await client.callTool({ name: "recommend_videos", arguments: arguments_ });
    expect(a.isError).not.toBe(true);
    const first = body(a as CallToolResult);
    expect(first).toMatchObject({ schema_version: "1.0", status: "ok", data: { personalised: true } });
    expect(first.data.results.map((v: { video_id: string }) => v.video_id)).toEqual(["vid003AAAAA"]);
    expect(first.data.results[0].source_signals).toHaveLength(3);
    expect(first.data.results[0].matched_terms).toContain("python");
    expect(first.data.results).toEqual(body(await client.callTool({ name: "recommend_videos", arguments: arguments_ }) as CallToolResult).data.results);
    expect(first.request_id).toBeTruthy(); expect(first.retrieved_at).toBeTruthy();
  });
  it("returns an honest fallback error for unowned playlist selection", async () => {
    const r = await client.callTool({ name: "recommend_videos", arguments: { sources: ["playlists"], playlist_ids: ["PL_other"] } });
    expect(r.isError).toBe(true);
    expect(body(r as CallToolResult).error).toMatchObject({ code: "INSUFFICIENT_DATA", retryable: false });
  });
  it("rejects unknown fields through tools/call", async () => {
    const r = await client.callTool({ name: "recommend_videos", arguments: { sources: ["likes"], user_id: "other" } });
    expect(r.isError).toBe(true);
  });
});
