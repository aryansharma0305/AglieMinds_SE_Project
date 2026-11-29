import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { RequestContext } from "../src/core/context.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import type { RawVideo } from "../src/providers/types.js";
import { loadEnv } from "../src/config/env.js";
import { PythonScoringClient, type TopicGraph } from "../src/worker/scoringClient.js";
import { TopicPathService, findShortestPath, linksForPath, ConnectTopicsInput } from "../src/services/topicPath.js";
import { QuotaService } from "../src/quota/service.js";
import { MemoryQuotaBackend } from "../src/quota/backend.js";
import { YouTubeApiProvider } from "../src/providers/youtubeApi.js";

const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
beforeAll(() => worker.start(), 15000);
afterAll(() => worker.stop());
afterEach(() => vi.restoreAllMocks());
const id = (i: number) => `vid${String(i).padStart(8, "0")}`;
const video = (i: number, title: string): RawVideo => ({ id: id(i), snippet: { title, description: "", channelId: "UCfixture", channelTitle: "Synthetic", defaultAudioLanguage: "en-US", liveBroadcastContent: "none" }, contentDetails: { duration: "PT1M" }, status: { privacyStatus: "public" } });
const run = async (provider = new FixtureProvider({ videos: [video(1, "alpha bridge"), video(2, "bridge omega")] }), input = { topic_a: "alpha", topic_b: "omega", max_steps: 5 }, pages = 4) => {
  const ctx = new RequestContext();
  return ctx.run(() => new TopicPathService(provider, worker, pages).connect(ctx, input));
};
const edge = (from: string, to: string) => ({ from, to, score: 0.5, terms: ["shared"] });

describe("FR-10 shortest supported path", () => {
  it("finds the fewest videos and breaks equal-length ties by ID", () => {
    const graph: TopicGraph = { edges: [edge("topic:a", id(2)), edge(id(2), "topic:b"), edge("topic:a", id(1)), edge(id(1), "topic:b")] };
    expect(findShortestPath(graph, [id(2), id(1)], 5)).toEqual([id(1)]);
    expect(linksForPath(graph, [id(1)])!.map(l => [l.from, l.to])).toEqual([["topic:a", id(1)], [id(1), "topic:b"]]);
  });
  it("does not use direct topic links, cycles or unsupported zero-score links", () => {
    const graph: TopicGraph = { edges: [edge("topic:a", "topic:b"), edge("topic:a", id(1)), edge(id(1), id(2)), { ...edge(id(2), "topic:b"), score: 0 }] };
    expect(findShortestPath(graph, [id(1), id(2)], 10)).toBeNull();
    expect(linksForPath(graph, [id(1), id(2)])).toBeNull();
  });
  it("obeys the maximum number of video steps", () => {
    const graph: TopicGraph = { edges: [edge("topic:a", id(1)), edge(id(1), id(2)), edge(id(2), "topic:b")] };
    expect(findShortestPath(graph, [id(1), id(2)], 1)).toBeNull();
    expect(findShortestPath(graph, [id(1), id(2)], 2)).toEqual([id(1), id(2)]);
  });
});

describe("FR-10 public topic path service with real TF-IDF", () => {
  it("returns supported ordered videos, endpoint links and an exact duration", async () => {
    const r = await run();
    expect(r.data.steps.map(v => v.video_id)).toEqual([id(1), id(2)]);
    expect(r.data.total_duration_seconds).toBe(120);
    expect(r.data.links.map(l => l.matched_terms)).toEqual([["alpha"], ["bridge"], ["omega"]]);
    expect(r.data.links.every(l => l.score > 0 && l.score <= 1)).toBe(true);
    expect(r.data.saving.topic_path.video_ids).toEqual([id(1), id(2)]);
    expect(r.coverage).toMatchObject({ search_pages: 2, candidates_considered: 2, eligible: 2, returned: 2 });
  });
  it("returns the same ordered path when metadata arrives in reverse order", async () => {
    const provider = new FixtureProvider({ videos: [video(2, "alpha omega"), video(1, "alpha omega")] });
    const a = await run(provider), b = await run(provider);
    expect(a.data.steps.map(v => v.video_id)).toEqual([id(1)]);
    expect(a.data.steps).toEqual(b.data.steps);
    expect(a.data.links).toEqual(b.data.links);
  });
  it("returns NO_TOPIC_PATH with coverage rather than unrelated videos", async () => {
    await expect(run(new FixtureProvider({ videos: [video(1, "alpha python"), video(2, "omega astronomy")] }))).rejects.toMatchObject({ code: "NO_TOPIC_PATH", coverage: { candidates_considered: 2, eligible: 2, returned: 0 } });
  });
  it("fails a chain exceeding max_steps without changing the step constraint", async () => {
    await expect(run(undefined, { topic_a: "alpha", topic_b: "omega", max_steps: 1 })).rejects.toMatchObject({ code: "NO_TOPIC_PATH" });
  });
  it.each(["privacy", "live", "upcoming", "missing_live", "missing_status", "duration", "zero", "invalid_duration"])("excludes videos with %s", async issue => {
    const v = video(1, "alpha omega");
    if (issue === "privacy") v.status!.privacyStatus = "unlisted";
    if (issue === "live" || issue === "upcoming") v.snippet!.liveBroadcastContent = issue;
    if (issue === "missing_live") delete v.snippet!.liveBroadcastContent;
    if (issue === "missing_status") delete v.status;
    if (issue === "duration") delete v.contentDetails;
    if (issue === "zero") v.contentDetails!.duration = "PT0S";
    if (issue === "invalid_duration") v.contentDetails!.duration = "PT9999999999999999999999999H";
    await expect(run(new FixtureProvider({ videos: [v] }))).rejects.toMatchObject({ code: "NO_TOPIC_PATH", coverage: { eligible: 0 } });
  });
  it("uses declared audio language first and does not fall back when it is invalid", async () => {
    const v = video(1, "alpha omega"); v.snippet!.defaultAudioLanguage = "invalid"; v.snippet!.defaultLanguage = "en";
    const ctx = new RequestContext();
    await expect(ctx.run(() => new TopicPathService(new FixtureProvider({ videos: [v] }), worker, 2).connect(ctx, { topic_a: "alpha", topic_b: "omega", language: "en" }))).rejects.toMatchObject({ code: "NO_TOPIC_PATH", coverage: { excluded: { unknown_language: 1 } } });
    delete v.snippet!.defaultAudioLanguage;
    const fresh = new RequestContext();
    const r = await fresh.run(() => new TopicPathService(new FixtureProvider({ videos: [v] }), worker, 2).connect(fresh, { topic_a: "alpha", topic_b: "omega", language: "EN-us" }));
    expect(r.data.steps[0]!.language).toBe("en");
  });
  it.each([" Alpha!! ", "ＡＬＰＨＡ", "alpha", "ALPHA"])("rejects equivalent endpoints %s before provider calls", async topic => {
    const provider = new FixtureProvider({ videos: [] }); const spy = vi.spyOn(provider, "searchVideos");
    await expect(run(provider, { topic_a: topic, topic_b: "alpha", max_steps: 5 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(spy).not.toHaveBeenCalled();
  });
  it.each([{}, { topic_a: "", topic_b: "omega" }, { topic_a: "x".repeat(501), topic_b: "omega" }, { topic_a: "alpha", topic_b: "omega", max_steps: 0 }, { topic_a: "alpha", topic_b: "omega", max_steps: 11 }, { topic_a: "alpha", topic_b: "omega", max_steps: 1.5 }, { topic_a: "alpha", topic_b: "omega", language: "invalid" }, { topic_a: "alpha", topic_b: "omega", extra: true }])("rejects invalid schema %j", input => {
    expect(ConnectTopicsInput.safeParse(input).success).toBe(false);
  });
  it("caps global discovery at 100 unique IDs and batches details by 50", async () => {
    const provider = new FixtureProvider({ videos: Array.from({ length: 110 }, (_, i) => video(i, "alpha omega")) });
    vi.spyOn(provider, "searchVideos").mockImplementation(async p => ({ ids: Array.from({ length: 50 }, (_, i) => id(i + (p.q === "alpha" ? 0 : 50))), nextPageToken: "more" }));
    const details = vi.spyOn(provider, "videosList"); const search = vi.spyOn(provider, "searchVideos");
    const r = await run(provider);
    expect(r.coverage).toMatchObject({ candidates_considered: 100, search_pages: 2, search_capped: true });
    expect(details.mock.calls.map(([ids]) => ids.length)).toEqual([50, 50]);
    expect(search.mock.calls.length).toBe(2);
  });
  it("shares the four-page cap across both endpoints and stops looping pages", async () => {
    const provider = new FixtureProvider({ videos: [video(1, "alpha omega")] });
    const search = vi.spyOn(provider, "searchVideos").mockResolvedValue({ ids: [id(1), id(1), "bad"], nextPageToken: "loop" });
    const r = await run(provider);
    expect(search.mock.calls).toHaveLength(4);
    expect(r.coverage).toMatchObject({ candidates_considered: 1, search_pages: 4, excluded_duplicates: 7, excluded_malformed_ids: 4, pagination_incomplete: true });
  });
  it("uses the smaller configured page budget and a combined query for one page", async () => {
    const provider = new FixtureProvider({ videos: [video(1, "alpha omega")] });
    const search = vi.spyOn(provider, "searchVideos");
    const r = await run(provider, undefined, 1);
    expect(r.coverage.search_pages).toBe(1);
    expect(search.mock.calls[0]![0].q).toBe("alpha omega");
  });
  it("preserves worker and provider errors instead of reporting a disconnected graph", async () => {
    const provider = new FixtureProvider({ videos: [] });
    vi.spyOn(provider, "searchVideos").mockRejectedValue(new AppError(ErrorCode.QUOTA_EXCEEDED, "Quota exhausted"));
    await expect(run(provider)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    vi.spyOn(worker, "topicGraph").mockRejectedValueOnce(new AppError(ErrorCode.SERVICE_UNAVAILABLE, "worker"));
    await expect(run()).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });
  it("uses FR-8 charging and cache while keeping account access unnecessary", async () => {
    const quota = new QuotaService(new MemoryQuotaBackend());
    const provider = new YouTubeApiProvider("synthetic-key", quota.wrapFetch(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/search")) return Response.json({ items: [{ id: { videoId: id(1) } }] });
      if (url.pathname.endsWith("/videos")) return Response.json({ items: [video(1, "alpha omega")] });
      throw new Error("Unmatched request; external network disabled");
    }));
    const service = new TopicPathService(provider, worker, 2);
    const ctx = new RequestContext(); await ctx.run(() => service.connect(ctx, { topic_a: "alpha", topic_b: "omega" }));
    expect(ctx.quotaScope.usage.consumed).toEqual({ general: 1, search: 2 });
    const next = new RequestContext(); await next.run(() => service.connect(next, { topic_a: "alpha", topic_b: "omega" }));
    expect(next.quotaScope.usage.consumed).toEqual({ general: 0, search: 0 });
    expect(next.quotaScope.usage.cache_hits).toBe(3);
  });
  it("counts malformed live search slots and continues unseen pagination within budget", async () => {
    const provider = new YouTubeApiProvider("synthetic", new QuotaService(new MemoryQuotaBackend()).wrapFetch(async input => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/videos")) return Response.json({ items: [video(1, "alpha omega")] });
      return Response.json(url.searchParams.has("pageToken") ? { items: [{ id: { videoId: id(1) } }] } : { items: [{ id: {} }], nextPageToken: "next" });
    }));
    const ctx = new RequestContext();
    const r = await ctx.run(() => new TopicPathService(provider, worker, 4).connect(ctx, { topic_a: "alpha", topic_b: "omega" }));
    expect(r.coverage).toMatchObject({ search_pages: 4, candidates_considered: 1, excluded_malformed_ids: 2 });
  });
  it("scores the full sparse 100-video sample within the normal worker deadline", async () => {
    const vs = Array.from({ length: 100 }, (_, i) => ({ ...video(i, "alpha omega"), snippet: { ...video(i, "alpha omega").snippet!, description: Array.from({ length: 150 }, (_, j) => `term${i}word${j}`).join(" ") } }));
    const r = await run(new FixtureProvider({ videos: vs }));
    expect(r.coverage.eligible).toBe(100);
    expect(r.data.steps).toHaveLength(1);
  }, 15000);

  it("rejects malformed whole declared tags rather than accepting their apparent primary prefix", async () => {
    const v = video(1, "alpha omega"); v.snippet!.defaultAudioLanguage = "en-!!!"; v.snippet!.defaultLanguage = "en";
    const ctx = new RequestContext();
    await expect(ctx.run(() => new TopicPathService(new FixtureProvider({ videos: [v] }), worker, 2).connect(ctx, { topic_a: "alpha", topic_b: "omega", language: "en" }))).rejects.toMatchObject({ code: "NO_TOPIC_PATH", coverage: { excluded: { unknown_language: 1 } } });
  });
  it("excludes globally blocked candidates and respects a configured playback region", async () => {
    const v = video(1, "alpha omega"); v.contentDetails!.regionRestriction = { allowed: [] };
    await expect(run(new FixtureProvider({ videos: [v] }))).rejects.toMatchObject({ code: "NO_TOPIC_PATH", coverage: { excluded: { region_unavailable: 1 } } });
    v.contentDetails!.regionRestriction = { allowed: ["US"] };
    const ctx = new RequestContext();
    await expect(ctx.run(() => new TopicPathService(new FixtureProvider({ videos: [v] }), worker, 2, "IN").connect(ctx, { topic_a: "alpha", topic_b: "omega" }))).rejects.toMatchObject({ code: "NO_TOPIC_PATH" });
  });

});
