import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { buildServer } from "../src/mcp/server.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { ComparisonService } from "../src/services/comparison.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";
import { loadEnv } from "../src/config/env.js";

const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
const provider = new FixtureProvider({ videos: [{ id: "vid001AAAAA", snippet: { title: "Python matrices", description: "algebra" }, contentDetails: { duration: "PT2M" } }], publicPlaylists: [{ id: "PLcourse", snippet: { title: "Course" }, contentDetails: { itemCount: 1 } }], publicPlaylistItems: { PLcourse: ["vid001AAAAA"] } });
const server = buildServer(new DiscoveryService(new CatalogService(provider), worker, 1), undefined, undefined, undefined, { comparison: new ComparisonService(provider, worker) });
const client = new Client({ name: "fr9-test", version: "1" });
const a = { kind: "video", ref: "vid001AAAAA" };
const b = { kind: "playlist", ref: "https://www.youtube.com/playlist?list=PLcourse" };
const body = (r: CallToolResult) => JSON.parse((r.content[0] as { text: string }).text);
beforeAll(async () => { await worker.start(); const [c, s] = InMemoryTransport.createLinkedPair(); await server.connect(s); await client.connect(c); }, 15000);
afterAll(async () => { await client.close(); await server.close(); worker.stop(); });

describe("FR-9 MCP contract", () => {
  it("discovers a strict read-only comparison tool", async () => {
    const tool = (await client.listTools()).tools.find(t => t.name === "compare_learning_sources");
    expect(tool).toBeDefined();
    expect(tool!.annotations?.readOnlyHint).toBe(true);
    expect(tool!.inputSchema.additionalProperties).toBe(false);
  });
  it("compares mixed sources without account login and returns the common envelope", async () => {
    const r = await client.callTool({ name: "compare_learning_sources", arguments: { source_a: a, source_b: b } });
    expect(r.isError).not.toBe(true);
    const result = body(r as CallToolResult);
    expect(result).toMatchObject({ schema_version: "1.0", status: "ok", data: { shared_video_ids: ["vid001AAAAA"], topic_comparison: { score: 1 } }, cache: { stale: false }, quota: { consumed: { general: 0, search: 0 } } });
    expect(result.request_id).toBeTruthy();
    expect(result.retrieved_at).toBeTruthy();
    expect(result.data.scoring_version.comparison_scoring).toBe("two-source-tfidf-cosine-1.0");
  });
  it.each([{}, { source_a: a }, { source_a: a, source_b: b, extra: 1 }, { source_a: { ...a, kind: "channel" }, source_b: b }, { source_a: { ...a, extra: 1 }, source_b: b }, { source_a: { ...a, ref: "x".repeat(2049) }, source_b: b }])("rejects invalid schemas %j", async args => {
    const r = await client.callTool({ name: "compare_learning_sources", arguments: args });
    expect(r.isError).toBe(true);
  });
  it("returns safe unavailable and invalid reference errors", async () => {
    for (const [ref, code] of [["PLmissing", "PLAYLIST_UNAVAILABLE"], ["https://evil.example/playlist?list=PLcourse", "INVALID_INPUT"]]) {
      const r = await client.callTool({ name: "compare_learning_sources", arguments: { source_a: a, source_b: { kind: "playlist", ref } } });
      expect(r.isError).toBe(true);
      expect(body(r as CallToolResult).error).toMatchObject({ code, retryable: false });
    }
  });
});
