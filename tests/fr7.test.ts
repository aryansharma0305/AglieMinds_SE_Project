import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildServer, AnalyzeEngagementInput, RecommendVideosInput } from "../src/mcp/server.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { CatalogService } from "../src/services/catalog.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import type { Scorer } from "../src/worker/scoringClient.js";
import type { AccountFeatures } from "../src/mcp/server.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { PlaylistService, type PlaylistServiceDeps } from "../src/services/playlists.js";
import type { ConnectedAccount } from "../src/auth/authService.js";
import type { EngagementService } from "../src/services/engagement.js";

const closers: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of closers.splice(0)) await close(); });
async function connect(account: AccountFeatures = {}, engagement?: EngagementService) {
  const provider = new FixtureProvider({ videos: [{ id: "vid001AAAAA", snippet: { title: "Python", description: "metadata", tags: ["python"], categoryId: "27", defaultLanguage: "en" } }] });
  const videos = vi.spyOn(provider, "videosList");
  const server = buildServer(new DiscoveryService(new CatalogService(provider), {} as Scorer, 1), undefined, undefined, engagement, account);
  const client = new Client({ name: "fr7", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  closers.push(async () => { await client.close(); await server.close(); });
  return { client, videos };
}
const json = (result: unknown) => JSON.parse((result as { content: { text: string }[] }).content[0]!.text);
const resourceJson = (result: unknown) => JSON.parse((result as { contents: { text: string }[] }).contents[0]!.text);

describe("FR-7 MCP discovery and isolation", () => {
  it("negotiates resources and prompts while disconnected, and exposes only implemented tools", async () => {
    const { client } = await connect();
    expect((await client.listTools()).tools.map(t => t.name)).toEqual(["get_video", "find_similar_videos"]);
    expect((await client.listResources()).resources.map(r => r.uri)).toEqual(expect.arrayContaining(["yt://account/status", "yt://quota/status", "yt://skills/video-to-playlist"]));
    expect(resourceJson(await client.readResource({ uri: "yt://account/status" }))).toMatchObject({ connected: false });
    expect(resourceJson(await client.readResource({ uri: "yt://quota/status" }))).toMatchObject({ available: false });
    expect((await client.listPrompts()).prompts.map(p => p.name)).toContain("curate-learning-playlist");
    const prompt = await client.getPrompt({ name: "curate-learning-playlist", arguments: {} });
    expect(JSON.stringify(prompt)).toMatch(/topic.*total.*maximum.*language.*seed/i);
    expect(JSON.stringify(prompt)).toMatch(/never.*approve/i);
  });
  it("validates get_video before provider access and keeps serving after a failed call", async () => {
    const { client, videos } = await connect();
    for (const args of [{ video_ref: "bad" }, { video_ref: "vid001AAAAA", extra: true }, { video_ref: "x".repeat(2049) }]) {
      expect((await client.callTool({ name: "get_video", arguments: args })).isError).toBe(true);
    }
    expect(videos).not.toHaveBeenCalled();
    const out = json(await client.callTool({ name: "get_video", arguments: { video_ref: "https://youtu.be/vid001AAAAA" } }));
    expect(out.data.video).toMatchObject({ id: "vid001AAAAA", title: "Python", description: "metadata", tags: ["python"], category_id: "27" });
    videos.mockRejectedValueOnce(new Error("private provider detail"));
    expect((await client.callTool({ name: "get_video", arguments: { video_ref: "vid001AAAAA" } })).isError).toBe(true);
    expect(resourceJson(await client.readResource({ uri: "yt://account/status" }))).toMatchObject({ connected: false });
  });
  it("supports 500-character topics and the SRS period names without ambiguous combinations", () => {
    expect(RecommendVideosInput.safeParse({ sources: ["likes"], topic: "x".repeat(500) }).success).toBe(true);
    expect(RecommendVideosInput.safeParse({ sources: ["likes"], topic: "x".repeat(501) }).success).toBe(false);
    const period_a = { start: "2026-01-01T00:00:00Z", end: "2026-02-01T00:00:00Z" };
    const period_b = { start: "2026-02-01T00:00:00Z", end: "2026-03-01T00:00:00Z" };
    expect(AnalyzeEngagementInput.safeParse({ sources: ["likes"], period_a, period_b }).success).toBe(true);
    expect(AnalyzeEngagementInput.safeParse({ sources: ["likes"], period_a }).success).toBe(false);
    expect(AnalyzeEngagementInput.safeParse({ sources: ["likes"], period_a, period_b, periods: [period_a, period_b] }).success).toBe(false);
  });
  it("validates opaque resource arguments before authorization and isolates status failures", async () => {
    const requireAccount = vi.fn().mockRejectedValue(new AppError(ErrorCode.AUTH_REQUIRED, "Connect first."));
    const status = vi.fn().mockResolvedValue({ connected: false });
    const { client } = await connect({ auth: { status, requireAccount } as unknown as NonNullable<AccountFeatures["auth"]>, playlists: {} as NonNullable<AccountFeatures["playlists"]>, quota: { status: async () => { throw new Error("secret"); } } });
    expect((await client.listResourceTemplates()).resourceTemplates.map(t => t.uriTemplate)).toEqual(expect.arrayContaining(["yt://proposals/{proposal_id}/{revision}", "yt://operations/{operation_id}"]));
    expect(resourceJson(await client.readResource({ uri: "yt://proposals/bad/1" })).error.code).toBe("INVALID_INPUT");
    expect(requireAccount).not.toHaveBeenCalled();
    expect(resourceJson(await client.readResource({ uri: "yt://operations/op_abcdefgh" })).error.code).toBe("AUTH_REQUIRED");
    expect(resourceJson(await client.readResource({ uri: "yt://quota/status" })).error.code).toBe("INTERNAL");
    expect(json(await client.callTool({ name: "get_account_status", arguments: {} })).data.connected).toBe(false);
  });
  it("normalizes both engagement spellings to the existing service and rejects invalid periods before it runs", async () => {
    const analyze = vi.fn().mockResolvedValue({ data: { ok: true }, coverage: { complete: true } });
    const { client } = await connect({}, { analyze } as unknown as EngagementService);
    const period_a = { start: "2026-01-01T00:00:00Z", end: "2026-02-01T00:00:00Z" };
    const period_b = { start: "2026-02-01T00:00:00Z", end: "2026-03-01T00:00:00Z" };
    for (const name of ["analyse_engagement", "analyze_engagement"]) {
      expect((await client.callTool({ name, arguments: { sources: ["likes"], period_a, period_b } })).isError).not.toBe(true);
      expect(analyze.mock.lastCall![1].periods).toEqual([period_a, period_b]);
    }
    analyze.mockClear();
    expect((await client.callTool({ name: "analyse_engagement", arguments: { sources: ["likes"], period_a } })).isError).toBe(true);
    expect(analyze).not.toHaveBeenCalled();
  });
  it("reads only owner-scoped preview/status fields, then denies both after disconnect", async () => {
    let owner: ConnectedAccount | null = { channelId: "owner", channelTitle: "Owner", mode: "curate" };
    const provider = new FixtureProvider({ videos: [] });
    const providerCall = vi.spyOn(provider, "videosList");
    const playlists = new PlaylistService({ publicData: provider, searchPages: 1 } as PlaylistServiceDeps);
    await playlists.store.saveProposal({
      proposal_id: "prop_abcdefgh", revision: 1, kind: "create", channel_id: "owner", channel_title: "Owner", items: [],
      constraints: { topic: "python", total_duration_seconds: 600, min_total_duration_seconds: 0, max_video_duration_seconds: 300, language: "en", max_items: 25, seed_video_id: null },
      title: "Python", description: "Learn", privacy: "private", total_duration_seconds: 0, created_at: Date.now(), expires_at: Date.now() + 600000, fingerprint: "hidden-fingerprint",
    });
    await playlists.store.insertOperation({
      operation_id: "op_abcdefgh", channel_id: "owner", idempotency_key: "hidden-key", proposal_id: "prop_abcdefgh", revision: 1,
      fingerprint: "hidden-fingerprint", state: "completed", playlist_id: "PL1", title: "Python", privacy: "private", approved_video_ids: [], added_video_ids: [], writes_attempted: 0,
      created_at: Date.now(), updated_at: Date.now(), last_error: null, verified: true, resume_keys: [],
      pending_write: null, lease_until: 0, version: 0, purge_at: Date.now() + 600000,
    });
    const auth = {
      status: async () => ({ connected: Boolean(owner) }),
      requireAccount: async () => { if (!owner) throw new AppError(ErrorCode.AUTH_REQUIRED, "Connect first."); return owner; },
    } as unknown as NonNullable<AccountFeatures["auth"]>;
    const { client } = await connect({ auth, playlists });
    const uris = ["yt://proposals/prop_abcdefgh/1", "yt://operations/op_abcdefgh"];
    for (const uri of uris) {
      const result = await client.readResource({ uri });
      expect(JSON.stringify(result)).not.toMatch(/hidden|csrf|page_token|idempotency_key/);
      expect(resourceJson(result).error).toBeUndefined();
    }
    owner = { channelId: "other", channelTitle: "Other", mode: "read" };
    for (const uri of uris) expect(resourceJson(await client.readResource({ uri })).error.code).toBe("NOT_FOUND");
    owner = null;
    await playlists.forgetAccount("owner");
    for (const uri of uris) expect(resourceJson(await client.readResource({ uri })).error.code).toBe("AUTH_REQUIRED");
    expect(providerCall).not.toHaveBeenCalled();
  });
});
