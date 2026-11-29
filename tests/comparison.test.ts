import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { ComparisonService } from "../src/services/comparison.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import type { RawVideo } from "../src/providers/types.js";
import { RequestContext } from "../src/core/context.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";
import { loadEnv } from "../src/config/env.js";
import { YouTubeApiProvider } from "../src/providers/youtubeApi.js";
import { QuotaService } from "../src/quota/service.js";
import { MemoryQuotaBackend } from "../src/quota/backend.js";
import { AppError, ErrorCode } from "../src/core/errors.js";

const ids = ["vid001AAAAA", "vid002AAAAA", "vid003AAAAA"];
const videos: RawVideo[] = [
  { id: ids[0]!, snippet: { title: "Python algebra", description: "matrices", channelId: "UCone", channelTitle: "One", defaultAudioLanguage: "en-US", publishedAt: "2020-01-01T00:00:00Z", tags: ["secret_tag"] }, contentDetails: { duration: "PT2M" }, status: { privacyStatus: "public" } },
  { id: ids[1]!, snippet: { title: "Python astronomy", description: "planets", channelId: "UCtwo", channelTitle: "Two", defaultLanguage: "fr", publishedAt: "2021-01-01T00:00:00Z" }, status: { privacyStatus: "unlisted" } },
  { id: ids[2]!, snippet: { title: "Private", description: "hidden", publishedAt: "bad date" }, contentDetails: { duration: "PT1H" }, status: { privacyStatus: "private" } },
];
const data = {
  videos,
  publicPlaylists: [
    { id: "PLone", snippet: { title: "First" }, contentDetails: { itemCount: 6 } },
    { id: "PLtwo", snippet: { title: "Second" }, contentDetails: { itemCount: 1 } },
    { id: "PLempty", snippet: { title: "Empty" }, contentDetails: { itemCount: 0 } },
    { id: "PLlarge", snippet: { title: "Large" }, contentDetails: { itemCount: 101 } },
  ],
  publicPlaylistItems: { PLone: [ids[1]!, ids[0]!, ids[1]!, "missingAAAA", null, ids[2]!], PLtwo: [ids[0]!], PLempty: [], PLlarge: Array.from({ length: 101 }, (_, i) => i === 100 ? ids[1]! : ids[0]!) },
};
const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
beforeAll(() => worker.start(), 15000);
afterAll(() => worker.stop());
const source = (kind: "video" | "playlist", ref: string) => ({ kind, ref });
const run = async (provider: FixtureProvider, a = source("playlist", "PLone"), b = source("playlist", "PLtwo")) => {
  const ctx = new RequestContext();
  return ctx.run(() => new ComparisonService(provider, worker).compare(ctx, { source_a: a, source_b: b }));
};

describe("FR-9 comparison service with the real scoring worker", () => {
  it("reports counts and totals once per accessible video in playlist order", async () => {
    const r = await run(new FixtureProvider(data));
    expect(r.data.source_a.video_ids).toEqual([ids[1], ids[0]]);
    expect(r.data.source_a).toMatchObject({ title: "First", url: "https://www.youtube.com/playlist?list=PLone", unique_accessible_video_count: 2, known_total_duration_seconds: 120, unknown_duration_count: 1, declared_languages: ["en", "fr"], publication_date_range: { earliest: "2020-01-01T00:00:00.000Z", latest: "2021-01-01T00:00:00.000Z" } });
    expect(r.data.source_a.channels.map(c => c.id)).toEqual(["UCone", "UCtwo"]);
    expect(r.coverage.source_a).toMatchObject({ fetched: 6, duplicates: 1, unavailable: 3, unexamined: 0, capped: false, complete: false });
    expect(r.data.shared_video_ids).toEqual([ids[0]]);
    expect(r.data.unique_video_ids_a).toEqual([ids[1]]);
    expect(r.data.unique_video_ids_b).toEqual([]);
    expect(r.data.topic_comparison.shared_terms).toContain("python");
    expect(JSON.stringify(r.data.topic_comparison)).not.toContain("secret_tag");
  });
  it("caps raw entries at 100 without replacing repeated entries", async () => {
    const provider = new FixtureProvider(data);
    const pages = vi.spyOn(provider, "publicPlaylistItemsList");
    const r = await run(provider, source("playlist", "PLlarge"));
    expect(r.coverage.source_a).toMatchObject({ fetched: 100, duplicates: 99, unexamined: 1, capped: true, complete: false });
    expect(r.data.source_a.video_ids).toEqual([ids[0]]);
    expect(r.data.source_a.known_total_duration_seconds).toBe(120);
    expect(pages.mock.calls.filter(([p]) => p.playlistId === "PLlarge")).toHaveLength(2);
  });
  it.each([["video", ids[0]!, "video", ids[1]!], ["video", ids[0]!, "playlist", "PLtwo"], ["playlist", "PLtwo", "video", ids[0]!]] as const)("supports %s and %s source types", async (a, ar, b, br) => {
    const r = await run(new FixtureProvider(data), source(a, ar), source(b, br));
    expect(r.data.topic_comparison.score).not.toBeNull();
    expect(r.data.source_a.unique_accessible_video_count).toBe(1);
  });
  it("compares the same source consistently", async () => {
    const r = await run(new FixtureProvider(data), source("playlist", "PLtwo"), source("playlist", "PLtwo"));
    expect(r.data.topic_comparison.score).toBe(1);
    expect(r.data.unique_video_ids_a).toEqual([]);
  });
  it("returns unavailable similarity for an empty accessible playlist", async () => {
    const r = await run(new FixtureProvider(data), source("playlist", "PLempty"));
    expect(r.data.source_a.unique_accessible_video_count).toBe(0);
    expect(r.data.topic_comparison.score).toBeNull();
    expect(r.data.topic_comparison.unavailable_reason).toBe("insufficient_topic_text");
    expect(r.coverage.source_a.unexamined).toBe(0);
  });
  it("rejects both references before contacting a provider", async () => {
    const provider = new FixtureProvider(data);
    const read = vi.spyOn(provider, "videosList");
    await expect(run(provider, source("video", ids[0]!), source("video", "https://user@youtube.com/watch?v=vid001AAAAA"))).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(read).not.toHaveBeenCalled();
  });
  it.each([["video", "missingAAAA", "VIDEO_UNAVAILABLE"], ["video", ids[2]!, "VIDEO_UNAVAILABLE"], ["playlist", "PLmissing", "PLAYLIST_UNAVAILABLE"]] as const)("rejects inaccessible %s source", async (kind, ref, code) => {
    await expect(run(new FixtureProvider(data), source(kind, ref))).rejects.toMatchObject({ code });
  });
  it("preserves provider quota errors rather than returning partial success", async () => {
    const provider = new FixtureProvider(data);
    vi.spyOn(provider, "publicPlaylistItemsList").mockRejectedValue(new AppError(ErrorCode.QUOTA_EXCEEDED, "quota"));
    await expect(run(provider)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
  });
  it("leaves remaining entries unknown when a capped playlist has no total", async () => {
    const provider = new FixtureProvider(data);
    vi.spyOn(provider, "playlistsList").mockResolvedValue([{ id: "PLone" }, { id: "PLtwo" }]);
    vi.spyOn(provider, "publicPlaylistItemsList").mockImplementation(async () => ({ ids: Array(50).fill(ids[0]), nextPageToken: "more" }));
    const r = await run(provider);
    expect(r.coverage.source_a.unexamined).toBeNull();
    expect(r.coverage.source_a.complete).toBe(false);
  });
  it("counts missing raw slots toward the cap", async () => {
    const provider = new FixtureProvider({ ...data, publicPlaylists: [{ id: "PLslots", contentDetails: { itemCount: 101 } }], publicPlaylistItems: { PLslots: [...Array(100).fill(null), ids[0]!] } });
    const r = await run(provider, source("playlist", "PLslots"), source("video", ids[0]!));
    expect(r.coverage.source_a).toMatchObject({ fetched: 100, unavailable: 100, unexamined: 1 });
    expect(r.data.source_a.unique_accessible_video_count).toBe(0);
  });
  it("stops repeated pagination tokens and marks results partial", async () => {
    const provider = new FixtureProvider(data);
    vi.spyOn(provider, "publicPlaylistItemsList").mockResolvedValue({ ids: [ids[0]!], nextPageToken: "loop" });
    const r = await run(provider);
    expect(r.coverage.source_a.fetched).toBe(2);
    expect(r.coverage.source_a.complete).toBe(false);
  });
  it("keeps missing duration and invalid dates unknown", async () => {
    const provider = new FixtureProvider({ videos: [{ id: ids[0]!, snippet: { title: "Python", publishedAt: "bad date" }, contentDetails: { duration: "invalid" } }] });
    const r = await run(provider, source("video", ids[0]!), source("video", ids[0]!));
    expect(r.data.source_a).toMatchObject({ known_total_duration_seconds: 0, unknown_duration_count: 1, publication_date_range: null });
    expect(r.coverage.source_a.metadata_gaps).toMatchObject({ unknown_publication_dates: 1, unknown_channels: 1, unknown_languages: 1 });
  });
  it.each(["P", "PT", "PT999999999999999999999999999999999H"])("does not turn invalid duration %s into a known duration", async duration => {
    const provider = new FixtureProvider({ videos: [{ id: ids[0]!, snippet: { title: "Python" }, contentDetails: { duration } }] });
    const r = await run(provider, source("video", ids[0]!), source("video", ids[0]!));
    expect(r.data.source_a.unknown_duration_count).toBe(1);
    expect(r.data.source_a.known_total_duration_seconds).toBe(0);
  });
  it("excludes impossible calendar dates from the publication range", async () => {
    const provider = new FixtureProvider({ videos: [{ id: ids[0]!, snippet: { title: "Python", publishedAt: "2021-02-30T00:00:00Z" } }] });
    const r = await run(provider, source("video", ids[0]!), source("video", ids[0]!));
    expect(r.data.source_a.publication_date_range).toBeNull();
  });
  it("batches 100 unique videos in groups of 50 and restores playlist order", async () => {
    const unique = Array.from({ length: 100 }, (_, i) => `v${String(i).padStart(10, "0")}`);
    const provider = new FixtureProvider({ videos: unique.slice().reverse().map(id => ({ id, snippet: { title: "Python" }, contentDetails: { duration: "PT1M" } })), publicPlaylists: [{ id: "PLhundred", snippet: { title: "Hundred" }, contentDetails: { itemCount: 100 } }], publicPlaylistItems: { PLhundred: unique } });
    const reads = vi.spyOn(provider, "videosList");
    const r = await run(provider, source("playlist", "PLhundred"), source("playlist", "PLhundred"));
    expect(reads.mock.calls.map(([batch]) => batch.length)).toEqual([50, 50]);
    expect(r.data.source_a.video_ids).toEqual(unique);
    expect(r.data.source_a.known_total_duration_seconds).toBe(6000);
    expect(r.coverage.source_a).toMatchObject({ capped: false, partial: false, unexamined: 0 });
  });
  it("propagates worker failures instead of inventing a score", async () => {
    vi.spyOn(worker, "compare").mockRejectedValueOnce(new AppError(ErrorCode.SERVICE_UNAVAILABLE, "Restart worker"));
    await expect(run(new FixtureProvider(data))).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    vi.restoreAllMocks();
  });
  it("checks the deadline before reading a source", async () => {
    const ctx = new RequestContext(); ctx.quotaScope.deadline = Date.now() - 1;
    await expect(ctx.run(() => new ComparisonService(new FixtureProvider(data), worker).compare(ctx, { source_a: source("video", ids[0]!), source_b: source("video", ids[0]!) }))).rejects.toMatchObject({ code: "DEADLINE_EXCEEDED" });
  });

  it("charges comparison public reads through FR-8 and reuses cache without quota", async () => {
    const quota = new QuotaService(new MemoryQuotaBackend());
    const upstream: typeof fetch = async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/videos")) return Response.json({ items: [videos[0]] });
      if (url.pathname.endsWith("/playlists")) return Response.json({ items: [{ id: "PLpublic", snippet: { title: "Course" }, contentDetails: { itemCount: 1 } }] });
      if (url.pathname.endsWith("/playlistItems")) return Response.json({ items: [{ contentDetails: { videoId: ids[0] } }], pageInfo: { totalResults: 1 } });
      throw new Error("Unmatched request; external network is disabled");
    };
    const provider = new YouTubeApiProvider("synthetic-key", quota.wrapFetch(upstream));
    const service = new ComparisonService(provider, worker);
    const args = { source_a: source("video", ids[0]!), source_b: source("playlist", "PLpublic") };
    const first = new RequestContext(); await first.run(() => service.compare(first, args));
    expect(first.quotaScope.usage.consumed).toEqual({ general: 3, search: 0 });
    expect(first.quotaScope.usage.cache_hits).toBe(1);
    const second = new RequestContext(); const r = await second.run(() => service.compare(second, args));
    expect(second.quotaScope.usage.consumed).toEqual({ general: 0, search: 0 });
    expect(second.quotaScope.usage.cache_hits).toBe(4);
    expect(r.data.topic_comparison.score).toBe(1);
  });

  it("leaves unexamined unknown for terminal pages without a reported total", async () => {
    const provider = new FixtureProvider(data);
    vi.spyOn(provider, "playlistsList").mockResolvedValue([{ id: "PLone" }, { id: "PLtwo" }]);
    vi.spyOn(provider, "publicPlaylistItemsList").mockResolvedValue({ ids: [] });
    const r = await run(provider);
    expect(r.coverage.source_a.unexamined).toBeNull();
    expect(r.coverage.source_a.complete).toBe(false);
  });

  it("labels inconsistent playlist totals partial instead of claiming complete totals", async () => {
    const provider = new FixtureProvider(data);
    vi.spyOn(provider, "playlistsList").mockResolvedValue([{ id: "PLone", contentDetails: { itemCount: 1 } }, { id: "PLtwo", contentDetails: { itemCount: 1 } }]);
    vi.spyOn(provider, "publicPlaylistItemsList").mockResolvedValue({ ids: [ids[0]!, ids[1]!], totalResults: 2 });
    const r = await run(provider);
    expect(r.coverage.source_a).toMatchObject({ fetched: 2, partial: true, complete: false, totals_inconsistent: true });
    expect(r.data.source_a.duration_total_complete).toBe(false);
  });

  it("maps an explicit missing standalone video reason to VIDEO_UNAVAILABLE", async () => {
    const provider = new FixtureProvider(data);
    vi.spyOn(provider, "videosList").mockRejectedValue(new AppError(ErrorCode.PROVIDER_FAILURE, "Missing", { reason: "videoNotFound" }));
    await expect(run(provider, source("video", ids[0]!))).rejects.toMatchObject({ code: "VIDEO_UNAVAILABLE" });
  });

});
