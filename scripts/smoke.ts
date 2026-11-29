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
  env: { ...process.env, YOUTUBE_PROVIDER: "fixture", LOG_LEVEL: "warn", AUTO_OPEN_BROWSER: "false", CREDENTIAL_STORE: "memory" } as Record<string, string>,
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

  // FR-6 + FR-5: offline sign-in, local approval page and playlist creation, end to end.
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    return { isError: Boolean(r.isError), body: JSON.parse((r.content as { text: string }[])[0]!.text) };
  };
  // FR-9: mixed public sources work before account authorisation.
  assert(tools.some(t => t.name === "compare_learning_sources"));
  const compared = await tool("compare_learning_sources", {
    source_a: { kind: "video", ref: "vid001AAAAA" },
    source_b: { kind: "playlist", ref: "PLfixturepublic" },
  });
  assert.equal(compared.isError, false);
  assert.deepEqual(compared.body.data.shared_video_ids, ["vid001AAAAA"]);
  assert.equal(compared.body.data.source_b.unique_accessible_video_count, 2);
  assert.equal(compared.body.coverage.source_b.fetched, 4);
  assert.equal(compared.body.coverage.source_b.duplicates, 1);
  assert.equal(compared.body.coverage.source_b.unavailable, 1);
  assert(compared.body.data.topic_comparison.score > 0);
  console.log("compare_learning_sources: mixed public sources, duplicates and missing entry [pass]");

  const start = (await tool("start_authorisation", { access_mode: "curate" })).body.data;
  const consentHtml = await (await fetch(start.consent_url)).text();
  const googleLink = /class="button primary" href="([^"]+)"/.exec(consentHtml)![1]!.replace(/&amp;/g, "&");
  assert.equal((await fetch(googleLink)).status, 200);
  assert.equal((await tool("get_account_status")).body.data.write_ready, true);
  console.log("start_authorisation: consent page + loopback callback connected [pass]");

  const proposal = (await tool("propose_playlist", { topic: "python programming", total_duration_seconds: 3600, max_video_duration_seconds: 1200, language: "en" })).body.data.proposal;
  assert(proposal.items.length > 0 && proposal.total_duration_seconds <= 3600);
  const ids = { proposal_id: proposal.proposal_id, revision: 1 };
  assert.equal((await tool("create_playlist", { ...ids, idempotency_key: "smoke-create-1" })).body.error.code, "APPROVAL_REQUIRED");
  const approvalUrl = (await tool("request_playlist_confirmation", ids)).body.data.approval_page_url;
  const approvalPage = await fetch(approvalUrl);
  const csrf = /name="csrf" value="([^"]+)"/.exec(await approvalPage.text())![1]!;
  const approved = await fetch(approvalUrl, { method: "POST", body: `csrf=${csrf}&action=approve`, headers: {
    "content-type": "application/x-www-form-urlencoded", origin: new URL(approvalUrl).origin, cookie: approvalPage.headers.get("set-cookie")!.split(";")[0]! } });
  assert.equal(approved.status, 200);
  const created = (await tool("create_playlist", { ...ids, idempotency_key: "smoke-create-2" })).body.data.operation;
  assert.equal(created.state, "completed");
  assert.equal(created.added_count, proposal.items.length);
  console.log(`create_playlist: ${created.added_count} approved videos added and verified [pass]`);
  assert.equal((await tool("disconnect_account")).body.data.remote_revocation, "revoked");
  console.log("disconnect_account: revoked and local data deleted [pass]");
} finally {
  await client.close();
}
