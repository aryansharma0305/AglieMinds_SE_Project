import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { RequestContext } from "../src/core/context.js";
import { loadEnv } from "../src/config/env.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";
import { RecommendationService } from "../src/services/recommendations.js";
import { collectAccountProfile } from "../src/services/accountProfile.js";
import { YouTubeAccountProvider } from "../src/providers/accountProvider.js";
import type { RawVideo } from "../src/providers/types.js";

const video = (id: string, text = "python programming", language = "en"): RawVideo => ({ id,
  snippet: { title: text, description: text, defaultAudioLanguage: language, channelId: "UC_subscribed" }, status: { privacyStatus: "public" } });
const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
beforeAll(() => worker.start(), 20000);
afterAll(() => worker.stop());
const args = { sources: ["likes", "subscriptions", "playlists"] as ("likes" | "subscriptions" | "playlists")[], limit: 10 };
const make = () => new FixtureProvider({ videos: [video("liked"), video("saved"), video("candidate"), video("spanish", "python programming", "es"), video("cook", "baking cake")], account: {
  likedVideoIds: ["liked", "liked"], subscriptions: [{ id: "UC_subscribed", snippet: { title: "python programming" } }],
  playlists: [{ id: "PL1" }], playlistItems: { PL1: ["saved", "saved"] },
} });
const run = (p: FixtureProvider, input = args) => new RecommendationService(p, p, worker, 4).recommend(new RequestContext(), input);

describe("FR-3 profile recommendations", () => {
  it("uses all selected sources equally, excludes retrieved likes/playlists and explains every result", async () => {
    const r = await run(make());
    expect(r.data.sources.filter((s) => s.status === "contributing").map((s) => s.source)).toEqual(["likes", "subscriptions", "playlists"]);
    expect(r.data.results.map((v) => v.video_id)).toEqual(["candidate", "spanish"]);
    expect(r.data.sources.find((s) => s.source === "likes")).toMatchObject({ examined: 2, used: 1, duplicates: 1, weight: 1 / 3 });
    expect(r.data.sources.find((s) => s.source === "playlists")).toMatchObject({ examined: 2, used: 1, duplicates: 1 });
    expect(r.data.results[0]!.source_signals.map((s) => s.source)).toEqual(["likes", "subscriptions", "playlists"]);
    expect(r.data.results[0]!.reason).toContain("likes");
    expect(r.data.results[0]!.channel_id).toBe("UC_subscribed");
    expect(JSON.stringify(r.data)).not.toContain('"liked"');
  });

  it("filters by declared language and requested topic without generic padding", async () => {
    const input = { ...args, language: "en", topic: "python" };
    const r = await new RecommendationService(make(), make(), worker, 4).recommend(new RequestContext(), input);
    expect(r.data.results.map((v) => v.video_id)).toEqual(["candidate"]);
    expect(r.coverage.excluded_language).toBe(1);
    expect(r.data.personalised).toBe(true);
  });

  it("does not silently substitute public data for empty account sources", async () => {
    const p = new FixtureProvider({ videos: [video("public")] });
    await expect(run(p)).rejects.toMatchObject({ code: "INSUFFICIENT_DATA", message: expect.stringMatching(/topic or.*seed/i) });
  });

  it("reports unselected, empty and inaccessible sources distinctly while preserving useful data", async () => {
    const p = make();
    vi.spyOn(p, "subscriptionsList").mockResolvedValue({ items: [] });
    vi.spyOn(p, "ownedPlaylistsList").mockRejectedValue(new AppError(ErrorCode.PROVIDER_FAILURE, "denied", { reason: "forbidden" }));
    const r = await run(p);
    expect(r.data.sources.map((s) => s.status)).toEqual(["contributing", "empty", "unavailable"]);
    expect(r.coverage.complete).toBe(false);
    const selected = await run(make(), { sources: ["likes"], limit: 10 });
    expect(selected.data.sources.map((s) => s.status)).toEqual(["contributing", "not_selected", "not_selected"]);
  });

  it.each(["quotaExceeded", "network"])("propagates %s rather than hiding failed collection", async (reason) => {
    const p = make();
    vi.spyOn(p, "likedVideosList").mockRejectedValue(new AppError(ErrorCode.PROVIDER_FAILURE, "retry", { reason }));
    await expect(run(p)).rejects.toMatchObject({ code: "PROVIDER_FAILURE", reason });
  });

  it("requires renewed login on expired credentials instead of using other account data", async () => {
    const p = make();
    vi.spyOn(p, "likedVideosList").mockRejectedValue(new AppError(ErrorCode.AUTH_REQUIRED, "renew login"));
    await expect(run(p)).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("never reads the contents of a playlist that is not owned", async () => {
    const p = make();
    const read = vi.spyOn(p, "playlistItemsList");
    const r = await new RecommendationService(p, p, worker, 4).recommend(new RequestContext(), { ...args, playlist_ids: ["PL_foreign"] });
    expect(read).not.toHaveBeenCalled();
    expect(r.data.sources.find((s) => s.source === "playlists")).toMatchObject({ status: "unavailable", unavailable: 1 });
  });

  it("keeps available playlists when another selected playlist is unavailable", async () => {
    const p = make();
    const r = await new RecommendationService(p, p, worker, 4).recommend(new RequestContext(), { ...args, playlist_ids: ["PL1", "PL_missing"] });
    expect(r.data.sources.find((s) => s.source === "playlists")).toMatchObject({ status: "contributing", unavailable: 1, used: 1 });
    expect(r.coverage.complete).toBe(false);
    expect(r.data.results.some((v) => v.video_id === "saved")).toBe(false);
  });

  it("caps raw liked entries at 200 even when pages contain duplicates", async () => {
    const p = make();
    let examined = 0;
    vi.spyOn(p, "likedVideosList").mockImplementation(async ({ maxResults }) => {
      examined += maxResults;
      return { items: Array.from({ length: maxResults }, () => video("liked")), nextPageToken: String(examined) };
    });
    const r = await run(p, { sources: ["likes"], limit: 10 });
    expect(examined).toBe(200);
    expect(r.data.sources[0]).toMatchObject({ examined: 200, used: 1, duplicates: 199, capped: true });
  });

  it("caps subscriptions at 100 and playlists at five times 100 raw entries", async () => {
    const p = make();
    let subs = 0;
    vi.spyOn(p, "subscriptionsList").mockImplementation(async ({ maxResults }) => {
      const start = subs; subs += maxResults;
      return { items: Array.from({ length: maxResults }, (_, i) => ({ id: `UC${start + i}`, snippet: { title: "python" } })), nextPageToken: String(subs) };
    });
    vi.spyOn(p, "ownedPlaylistsList").mockResolvedValue({ items: Array.from({ length: 6 }, (_, i) => ({ id: `PL${i}` })), nextPageToken: "more" });
    const seen = new Map<string, number>();
    vi.spyOn(p, "playlistItemsList").mockImplementation(async ({ playlistId, maxResults }) => {
      const count = (seen.get(playlistId) ?? 0) + maxResults; seen.set(playlistId, count);
      return { ids: Array.from({ length: maxResults }, () => "saved"), nextPageToken: String(count) };
    });
    const r = await run(p);
    expect(subs).toBe(100);
    expect([...seen.values()]).toEqual([100, 100, 100, 100, 100]);
    expect(r.data.sources[1]).toMatchObject({ examined: 100, capped: true });
    expect(r.data.sources[2]).toMatchObject({ examined: 500, used: 1, capped: true });
  });

  it("reports pagination loops and does not request endlessly", async () => {
    const p = make();
    const read = vi.spyOn(p, "likedVideosList").mockResolvedValue({ items: [video("liked")], nextPageToken: "same" });
    const r = await run(p, { sources: ["likes"], limit: 10 });
    expect(read).toHaveBeenCalledTimes(2);
    expect(r.data.sources[0]!.capped).toBe(true);
  });

  it("inspects at most 100 unique candidate videos and sorts equal scores by ID", async () => {
    const p = make();
    vi.spyOn(p, "searchVideos").mockImplementation(async ({ pageToken }) => {
      const start = Number(pageToken ?? 0);
      return { ids: Array.from({ length: 50 }, (_, i) => `candidate${String(start + i).padStart(3, "0")}`), nextPageToken: String(start + 50) };
    });
    const get = p.videosList.bind(p);
    const inspected: string[] = [];
    vi.spyOn(p, "videosList").mockImplementation(async (ids) => {
      if (ids[0]?.startsWith("candidate")) { inspected.push(...ids); return ids.map((id) => video(id)); }
      return get(ids);
    });
    const r = await run(p, { sources: ["likes"], limit: 10 });
    expect(inspected).toHaveLength(100);
    expect(r.coverage.candidates_considered).toBe(100);
    expect(r.coverage.search_pages).toBe(2);
    expect(r.data.results[0]!.video_id).toBe("candidate000");
  });

  it("reports missing candidate metadata without inventing results", async () => {
    const p = make();
    vi.spyOn(p, "searchVideos").mockResolvedValue({ ids: ["missing"] });
    const r = await run(p);
    expect(r.data.results).toEqual([]);
    expect(r.coverage.unavailable_candidates).toBe(1);
    expect(r.coverage.complete).toBe(false);
  });

  it("applies the topic filter even when upstream search returns unrelated videos", async () => {
    const p = make();
    vi.spyOn(p, "searchVideos").mockResolvedValue({ ids: ["candidate", "cook"] });
    const r = await new RecommendationService(p, p, worker, 4).recommend(new RequestContext(), { ...args, topic: "python" });
    expect(r.data.results.map((v) => v.video_id)).toEqual(["candidate"]);
    expect(r.coverage.excluded_topic).toBe(1);
  });

  it("reports omitted playlists when the fifth owned list occurs partway through the last page", async () => {
    const p = make();
    vi.spyOn(p, "ownedPlaylistsList").mockImplementation(async ({ pageToken }) => ({
      items: (pageToken ? ["PL4", "PL5", "PL6"] : ["PL1", "PL2", "PL3"]).map((id) => ({ id })),
      nextPageToken: pageToken ? undefined : "next",
    }));
    vi.spyOn(p, "playlistItemsList").mockResolvedValue({ ids: ["saved"] });
    const r = await run(p);
    expect(r.data.sources[2]).toMatchObject({ playlists_examined: 5, ownership_pages: 2, capped: true });
    expect(r.coverage.complete).toBe(false);
  });

  it("finds a selected owned playlist on a later page", async () => {
    const p = make();
    vi.spyOn(p, "ownedPlaylistsList").mockImplementation(async ({ pageToken }) => pageToken
      ? { items: [{ id: "PL1" }] }
      : { items: [{ id: "PL_other" }], nextPageToken: "next" });
    const r = await new RecommendationService(p, p, worker, 4).recommend(new RequestContext(), { sources: ["playlists"], playlist_ids: ["PL1"], limit: 5 });
    expect(r.data.sources[2]).toMatchObject({ status: "contributing", used: 1, ownership_pages: 2 });
  });

  it("bounds unsuccessful ownership lookup and does not read an unverified list", async () => {
    const p = make();
    let page = 0;
    vi.spyOn(p, "ownedPlaylistsList").mockImplementation(async () => ({ items: [{ id: `other${page++}` }], nextPageToken: String(page) }));
    const read = vi.spyOn(p, "playlistItemsList");
    const r = await new RecommendationService(p, p, worker, 4).recommend(new RequestContext(), { ...args, playlist_ids: ["PL_missing"] });
    expect(page).toBe(20);
    expect(read).not.toHaveBeenCalled();
    expect(r.data.sources[2]).toMatchObject({ status: "unavailable", capped: true, ownership_pages: 20 });
  });

  it("preserves partial source evidence when a later page becomes inaccessible", async () => {
    const p = make();
    vi.spyOn(p, "likedVideosList").mockImplementation(async ({ pageToken }) => {
      if (pageToken) throw new AppError(ErrorCode.PROVIDER_FAILURE, "unavailable", { reason: "forbidden" });
      return { items: [video("liked")], nextPageToken: "later" };
    });
    const r = await run(p, { sources: ["likes"], limit: 5 });
    expect(r.data.sources[0]).toMatchObject({ status: "contributing", used: 1, unavailable: 1, capped: false });
    expect(r.coverage.complete).toBe(false);
  });

  it("uses authorised playlist metadata even when public access cannot see the saved video", async () => {
    const privateSaved = { ...video("private_saved"), status: { privacyStatus: "private" } };
    const account = new FixtureProvider({ videos: [privateSaved], account: { playlists: [{ id: "PL1" }], playlistItems: { PL1: ["private_saved"] } } });
    const publicData = new FixtureProvider({ videos: [video("candidate")] });
    const r = await new RecommendationService(publicData, account, worker, 4).recommend(new RequestContext(), { sources: ["playlists"], playlist_ids: ["PL1"], limit: 5 });
    expect(r.data.sources[2]).toMatchObject({ status: "contributing", used: 1, unavailable: 0 });
    expect(r.data.results.map((v) => v.video_id)).toEqual(["candidate"]);
    expect(JSON.stringify(r.data)).not.toContain("private_saved");
  });

  it("replaces private collection IDs with ordinal document IDs before worker scoring", async () => {
    const profile = await collectAccountProfile(make(), worker, args);
    expect(profile.sources.flatMap((s) => s.docs.map((d) => d.id))).toEqual(["likes:0", "subscriptions:0", "playlists:0"]);
    expect(profile.excluded.has("liked")).toBe(true);
  });

  it("bounds distinct empty pages instead of looping until an item appears", async () => {
    const p = make();
    let calls = 0;
    vi.spyOn(p, "subscriptionsList").mockImplementation(async () => ({ items: [], nextPageToken: ++calls < 10 ? String(calls) : undefined }));
    const r = await run(p);
    expect(calls).toBe(2);
    expect(r.data.sources[1]).toMatchObject({ status: "empty", capped: true });
  });

  it("counts malformed raw source entries towards the inspection limit and reports their omission", async () => {
    const p = make();
    let calls = 0;
    vi.spyOn(p, "subscriptionsList").mockImplementation(async () => ({ items: [], inspected: 50, nextPageToken: ++calls < 10 ? String(calls) : undefined }));
    const r = await run(p);
    expect(calls).toBe(2);
    expect(r.data.sources[1]).toMatchObject({ examined: 100, unavailable: 100, status: "unavailable", capped: true });
  });

  it("preserves useful likes when the authorised subscriptions endpoint denies access", async () => {
    const publicData = make();
    const account = new YouTubeAccountProvider(() => "test-access", async (input) => String(input).includes("subscriptions")
      ? Response.json({ error: { errors: [{ reason: "subscriptionForbidden" }] } }, { status: 403 })
      : Response.json({ items: [video("liked")] }));
    const r = await new RecommendationService(publicData, account, worker, 4).recommend(new RequestContext(), { sources: ["likes", "subscriptions"], limit: 5 });
    expect(r.data.sources[0]!.status).toBe("contributing");
    expect(r.data.sources[1]!.status).toBe("unavailable");
    expect(r.data.results.length).toBeGreaterThan(0);
    expect(r.coverage.complete).toBe(false);
  });
});
