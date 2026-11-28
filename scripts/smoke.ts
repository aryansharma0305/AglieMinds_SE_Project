/**
 * Smoke test: spawns the MCP server over stdio and checks discovery, recommendations and analysis.
 * Usage: npm run smoke   (uses offline fixtures and requires the Python worker dependencies)
 *        npm run smoke -- <video_ref>
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";

const videoRef = process.argv[2] ?? "vid008AAAAA";
const transport = new StdioClientTransport({
  command: "npx",
  args: ["tsx", "src/index.ts"],
  env: { ...process.env, YOUTUBE_PROVIDER: "fixture", LOG_LEVEL: "warn" } as Record<string, string>,
  stderr: "inherit",
});
const client = new Client({ name: "smoke", version: "0.0.1" });
try {
  await client.connect(transport);
  const tools = (await client.listTools()).tools;
  console.log("tools:", tools.map((t) => t.name));
  assert(tools.some((t) => t.name === "find_similar_channels"));
  assert(tools.some((t) => t.name === "recommend_videos"));

  const call = async (name: string, args: Record<string, unknown>, errorCode?: string) => {
    const r = await client.callTool({ name, arguments: args });
    const result = JSON.parse((r.content as { text: string }[])[0]!.text);
    assert.equal(Boolean(r.isError), Boolean(errorCode));
    if (errorCode) assert.equal(result.error.code, errorCode);
    else { assert.equal(result.status, "ok"); assert(result.data.results.length > 0); }
    console.log(`${name}: ${errorCode ?? `${result.data.results.length} ranked results`} [pass]`);
    return result;
  };

  await call("find_similar_videos", { video_ref: videoRef, limit: 5, language: "en" });
  await call("find_similar_videos", { video_ref: "https://evil.example.com/watch?v=vid001AAAAA" }, "INVALID_INPUT");
  const byHandle = await call("find_similar_channels", { channel_ref: "@pyacademy", limit: 5 });
  const byId = await call("find_similar_channels", { channel_ref: "UCfixturepyacademyxxxxxx", limit: 5 });
  assert.deepEqual(byHandle.data.results, byId.data.results);
  await call("find_similar_channels", { channel_ref: "https://evil.example.com/@pyacademy" }, "INVALID_INPUT");
  await call("find_similar_channels", { channel_ref: "@missingchannel" }, "CHANNEL_UNAVAILABLE");
  const recommendations = await call("recommend_videos", { sources: ["likes", "subscriptions", "playlists"], language: "en", limit: 5 });
  assert.equal(recommendations.data.personalised, true);
  for (const result of recommendations.data.results) {
    assert(!["vid001AAAAA", "vid002AAAAA", "vid003AAAAA", "vid004AAAAA"].includes(result.video_id));
    assert(result.source_signals.length > 0);
  }
  await call("recommend_videos", { sources: ["playlists"], playlist_ids: ["PLnotowned"] }, "INSUFFICIENT_DATA");
  const analysis = await client.callTool({ name: "analyze_engagement", arguments: { sources: ["likes", "subscriptions", "playlists"] } });
  assert(!analysis.isError);
  const summary = JSON.parse((analysis.content as { text: string }[])[0]!.text);
  assert.equal(summary.data.video_count, 4);
  assert.equal(summary.data.subscription_count, 1);
  console.log("analyze_engagement: distinct account counts [pass]");
} finally {
  await client.close();
}
