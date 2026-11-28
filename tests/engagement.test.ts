import { describe, expect, it, vi } from "vitest";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { EngagementService } from "../src/services/engagement.js";
import { RequestContext } from "../src/core/context.js";
import type { RawVideo } from "../src/providers/types.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import * as mcp from "../src/mcp/server.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { CatalogService } from "../src/services/catalog.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";

const video = (id: string, duration?: string, categoryId?: string): RawVideo => ({ id, snippet: { title: id, channelId: "channel1", categoryId, publishedAt: "2026-01-10T00:00:00Z" }, contentDetails: { duration } });
const fixture = () => new FixtureProvider({ videos: [video("a", "PT5M", "27"), video("b", "PT10M", "27"), video("c", "PT20M"), video("d", "PT40M", "28"), video("e", "PT41M", "28"), video("f")], account: {
  channelId: "owner", likedVideoIds: ["a", "a", "b", "c", "d", "e", "f"],
  subscriptions: [{ id: "channel1", subscribedAt: "2026-02-10T00:00:00Z" }],
  playlists: [{ id: "PL1" }], playlistItems: { PL1: ["a", "b"] },
  playlistAddedAt: { PL1: { a: "2026-01-10T00:00:00Z", b: "2026-02-10T00:00:00Z" } },
} });
const selection = { sources: ["likes", "subscriptions", "playlists"] as ("likes" | "subscriptions" | "playlists")[] };
const call = (service: EngagementService, args = selection) => service.analyze(new RequestContext(), args);

describe("FR-4 engagement analysis", () => {
  it("invalidates snapshots and pending saves on disconnect, and rejects unknown IDs before provider access", async () => {
    const p = fixture();
    const service = new EngagementService(p);
    const identity = vi.spyOn(p, "currentChannelId");
    await expect(service.analyze(new RequestContext(), { ...selection, compare_snapshot_id: "00000000-0000-4000-8000-000000000000", snapshot_consent: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(identity).not.toHaveBeenCalled();
    const saved = await service.analyze(new RequestContext(), { ...selection, save_snapshot: true, snapshot_consent: true });
    service.forgetAccount();
    await expect(service.analyze(new RequestContext(), { ...selection, compare_snapshot_id: saved.data.snapshot!.id, snapshot_consent: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const read = p.likedVideosList.bind(p);
    p.likedVideosList = async (params) => { const result = await read(params); service.forgetAccount(); return result; };
    await expect(service.analyze(new RequestContext(), { ...selection, save_snapshot: true, snapshot_consent: true })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });
  it("deduplicates combined videos and keeps subscriptions separate with honest duration and category totals", async () => {
    const r = await call(new EngagementService(fixture()));
    expect(r.data.video_count).toBe(6);
    expect(r.data.subscription_count).toBe(1);
    expect(r.data.categories).toMatchObject({ denominator: 6, missing: 2, items: [{ id: "27", count: 2 }, { id: "28", count: 2 }] });
    expect(r.data.channels.items[0]).toMatchObject({ id: "channel1", count: 6, percentage: 100 });
    expect(r.data.durations).toMatchObject({ known_count: 5, unknown_count: 1, mean_seconds: 1392, median_seconds: 1200, bins: [1, 1, 1, 1, 1] });
    expect(r.data.sources[0]).toMatchObject({ examined: 7, fetched: 7, used: 6, excluded: 1, duplicates: 1, missing_duration: 1, missing_category: 2, complete: true });
  });

  it("uses labelled real timestamps with half-open UTC periods and undefined percentages from zero", async () => {
    const service = new EngagementService(fixture());
    const r = await service.analyze(new RequestContext(), { ...selection, periods: [
      { start: "2026-01-01T00:00:00Z", end: "2026-02-01T00:00:00Z" },
      { start: "2026-02-01T00:00:00Z", end: "2026-03-01T00:00:00Z" },
    ] });
    expect(r.data.trends.likes.basis).toBe("video_publication_date_not_like_date");
    expect(r.data.comparison!.subscriptions).toMatchObject({ available: true, first_count: 0, second_count: 1, absolute_change: 1, percentage_change: null });
    expect(r.data.comparison!.playlists).toMatchObject({ available: true, first_count: 1, second_count: 1, absolute_change: 0, percentage_change: 0 });
  });

  it("does not turn unknown timestamps or zero-length videos into valid comparisons or average inputs", async () => {
    const p = new FixtureProvider({ videos: [video("zero", "PT0S")], account: { likedVideoIds: ["zero"], subscriptions: [{ id: "undated" }] } });
    const r = await new EngagementService(p).analyze(new RequestContext(), { sources: ["likes", "subscriptions"], periods: [
      { start: "2026-01-01T00:00:00Z", end: "2026-02-01T00:00:00Z" }, { start: "2026-02-01T00:00:00Z", end: "2026-03-01T00:00:00Z" },
    ] });
    expect(r.data.durations).toMatchObject({ known_count: 0, mean_seconds: null, median_seconds: null, nonpositive_count: 1 });
    expect(r.data.comparison!.subscriptions).toMatchObject({ available: false, reason: "missing_timestamps" });
  });

  it("requires consent and enforces snapshot owner, selection and 15-minute expiry", async () => {
    let now = Date.parse("2026-11-28T00:00:00Z");
    const p = fixture();
    const service = new EngagementService(p, () => now);
    await expect(service.analyze(new RequestContext(), { ...selection, save_snapshot: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const saved = await service.analyze(new RequestContext(), { ...selection, save_snapshot: true, snapshot_consent: true });
    const id = saved.data.snapshot!.id;
    const compared = await service.analyze(new RequestContext(), { ...selection, compare_snapshot_id: id, snapshot_consent: true });
    expect(compared.data.snapshot_comparison).toMatchObject({ available: true, first_observed_at: "2026-11-28T00:00:00.000Z", video_count: { absolute_change: 0 } });
    await expect(service.analyze(new RequestContext(), { sources: ["likes"], compare_snapshot_id: id, snapshot_consent: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    p.currentChannelId = async () => "different-owner";
    await expect(service.analyze(new RequestContext(), { ...selection, compare_snapshot_id: id, snapshot_consent: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    p.currentChannelId = async () => "owner";
    now += 15 * 60 * 1000;
    await expect(service.analyze(new RequestContext(), { ...selection, compare_snapshot_id: id, snapshot_consent: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });

  it("exposes the strict MCP analysis contract without needing a running Python worker", async () => {
    const p = fixture();
    const worker = new PythonScoringClient("missing-python", "unused.py", 1000);
    const server = mcp.buildServer(new DiscoveryService(new CatalogService(p), worker, 2), undefined, undefined, new EngagementService(p));
    const client = new Client({ name: "fr4-test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(b); await client.connect(a);
      const result = await client.callTool({ name: "analyze_engagement", arguments: selection });
      expect(result.isError).not.toBe(true);
      expect(JSON.parse((result.content as { text: string }[])[0]!.text)).toMatchObject({ status: "ok", data: { video_count: 6, subscription_count: 1 } });
      expect(mcp.AnalyzeEngagementInput.safeParse({ ...selection, account_id: "other" }).success).toBe(false);
      expect(mcp.AnalyzeEngagementInput.safeParse({ ...selection, periods: [{ start: "2026-02-01T00:00:00Z", end: "2026-03-01T00:00:00Z" }, { start: "2026-02-01T00:00:00Z", end: "2026-04-01T00:00:00Z" }] }).success).toBe(false);
    } finally { await client.close(); await server.close(); }
  });

  it("checks expiry after slow reads and timestamps new snapshots when collection finishes", async () => {
    let now = Date.parse("2026-11-28T00:00:00Z");
    const p = fixture();
    const service = new EngagementService(p, () => now);
    const saved = await service.analyze(new RequestContext(), { ...selection, save_snapshot: true, snapshot_consent: true });
    const read = p.likedVideosList.bind(p);
    p.likedVideosList = async (params) => { const result = await read(params); now += 2000; return result; };
    now += 15 * 60 * 1000 - 1000;
    await expect(service.analyze(new RequestContext(), { ...selection, compare_snapshot_id: saved.data.snapshot!.id, snapshot_consent: true })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    const fresh = await service.analyze(new RequestContext(), { ...selection, save_snapshot: true, snapshot_consent: true });
    expect(fresh.data.snapshot!.first_observed_at).toBe(new Date(now).toISOString());
    expect(Date.parse(fresh.data.snapshot!.expires_at) - now).toBe(15 * 60 * 1000);
  });
});
