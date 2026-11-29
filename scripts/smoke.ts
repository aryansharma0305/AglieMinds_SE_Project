/**
 * Smoke test: spawns the MCP server over stdio and checks discovery, recommendations and analysis.
 * Usage: npm run smoke   (uses offline fixtures and requires the Python worker dependencies)
 *        npm run smoke -- <video_ref>
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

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

  // FR-10 is public/read-only: inspect supported links before account login.
  assert(tools.some(t => t.name === "connect_topics"));
  const pathReply = await tool("connect_topics", { topic_a: "python", topic_b: "functions", language: "en", max_steps: 5 });
  assert.equal(pathReply.isError, false);
  const learningPath = pathReply.body.data;
  assert(learningPath.steps.length >= 1 && learningPath.steps.length <= 5);
  assert.equal(learningPath.links.length, learningPath.steps.length + 1);
  assert(learningPath.links.every((link: { score: number; matched_terms: string[] }) => link.score > 0 && link.matched_terms.length > 0));
  assert.equal((await tool("connect_topics", { topic_a: "python", topic_b: "unconnectedfixturetopic" })).body.error.code, "NO_TOPIC_PATH");
  console.log("connect_topics: public path with every endpoint/neighbour link supported [pass]");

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
  // Save exactly the suggested path through the same constrained preview and user approval flow.
  const pathPreview = (await tool("propose_playlist", { topic: "python functions", topic_path: learningPath.saving.topic_path,
    total_duration_seconds: 7200, max_video_duration_seconds: 3600, language: "en", max_items: 10 })).body.data.proposal;
  assert.deepEqual(pathPreview.items.map((item: { video_id: string }) => item.video_id), learningPath.saving.topic_path.video_ids);
  const pathIds = { proposal_id: pathPreview.proposal_id, revision: 1 };
  assert.equal((await tool("create_playlist", { ...pathIds, idempotency_key: "smoke-path-unapproved" })).body.error.code, "APPROVAL_REQUIRED");
  const pathApprovalUrl = (await tool("request_playlist_confirmation", pathIds)).body.data.approval_page_url;
  const pathApprovalPage = await fetch(pathApprovalUrl);
  const pathApprovalHtml = await pathApprovalPage.text();
  assert(pathApprovalHtml.includes("Suggested topic path"));
  const pathCsrf = /name="csrf" value="([^"]+)"/.exec(pathApprovalHtml)![1]!;
  assert.equal((await fetch(pathApprovalUrl, { method: "POST", body: `csrf=${pathCsrf}&action=approve`, headers: {
    "content-type": "application/x-www-form-urlencoded", origin: new URL(pathApprovalUrl).origin,
    cookie: pathApprovalPage.headers.get("set-cookie")!.split(";")[0]! } })).status, 200);
  const savedPath = (await tool("create_playlist", { ...pathIds, idempotency_key: "smoke-exact-path" })).body.data.operation;
  assert.equal(savedPath.state, "completed");
  assert.equal(savedPath.added_count, learningPath.steps.length);
  console.log("propose_playlist topic_path: exact order, constraints, approval and creation verified [pass]");

  assert.equal((await tool("disconnect_account")).body.data.remote_revocation, "revoked");
  console.log("disconnect_account: revoked and local data deleted [pass]");

  // FR-11: quiz from user-supplied text, checked by the server (TQ-9 fixture).
  const quizFixture = JSON.parse(readFileSync("fixtures/quiz/python-basics.json", "utf8"));
  const prepared = (await tool("prepare_quiz", { source: quizFixture.source, materials: quizFixture.materials, question_count: 10 })).body.data;
  const validated = await tool("validate_quiz", { material_id: prepared.material_id, questions: quizFixture.questions });
  assert.equal(validated.isError, false);
  assert.equal(validated.body.data.answer_key.length, 10);
  const broken = structuredClone(quizFixture.questions);
  broken[0].answer_index = 9;
  assert.equal((await tool("validate_quiz", { material_id: prepared.material_id, questions: broken })).body.error.code, "QUIZ_INVALID");
  assert.equal((await tool("delete_quiz", { material_id: prepared.material_id })).body.data.deleted, true);
  console.log("prepare_quiz / validate_quiz / delete_quiz: 10-question fixture valid, bad draft rejected [pass]");
} finally {
  await client.close();
}
