import { describe, expect, it, vi } from "vitest";
import { RequestContext } from "../src/core/context.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import type { RawVideo } from "../src/providers/types.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import type { Scorer } from "../src/worker/scoringClient.js";

const seed = "vid001AAAAA";
const video = (id: string, language?: string): RawVideo => ({
  id, snippet: { title: "Python functions", description: "Parameters and return values", defaultAudioLanguage: language },
  contentDetails: { duration: "PT10M" }, status: { privacyStatus: "public" },
});
// Controlled worker responses isolate selection/coverage from the separately tested TF-IDF algorithm.
const scorer = (): Scorer => ({
  version: { preprocess: "fixture", scoring: "fixture", sklearn: "fixture" }, ready: () => true,
  keywords: async () => ["python"],
  rank: async (_query, docs) => docs.map(d => ({ id: d.id, score: 0.5, terms: ["python"] })),
});
function setup(videos: RawVideo[] = [video(seed, "en")]) {
  const provider = new FixtureProvider({ videos });
  const worker = scorer();
  return { provider, worker, service: new DiscoveryService(new CatalogService(provider), worker, 4) };
}

describe("FR-1 coverage gaps identified in the submission audit", () => {
  it("stops at 100 unique candidates, excludes duplicate/seed IDs and reports the cap (FR-1.2)", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `v${String(i).padStart(10, "0")}`);
    const s = setup([video(seed, "en"), ...ids.map(id => video(id, "en"))]);
    const search = vi.spyOn(s.provider, "searchVideos").mockImplementation(async p => {
      const start = Number(p.pageToken ?? "0");
      return { ids: [seed, ...ids.slice(start, start + 48), ids[start]!], nextPageToken: String(start + 48) };
    });
    const ctx = new RequestContext();
    const out = await s.service.findSimilarVideos(ctx, { video_ref: seed, limit: 25 });
    expect(out.coverage).toMatchObject({ candidates_considered: 100, search_pages: 3, search_capped: true, complete: false });
    expect(search).toHaveBeenCalledTimes(3);
    expect(out.data.results).toHaveLength(25);
    expect(new Set(out.data.results.map(v => v.video_id)).size).toBe(25);
    expect(out.data.results.some(v => v.video_id === seed)).toBe(false);
    expect(ctx.warnings.join(" ")).toMatch(/cap/);
  });

  it("stops after four pages even when the provider repeats IDs and page tokens (FR-1.2)", async () => {
    const s = setup([video(seed), video("vid002AAAAA")]);
    const search = vi.spyOn(s.provider, "searchVideos").mockResolvedValue({ ids: [seed, "vid002AAAAA", "vid002AAAAA"], nextPageToken: "repeated" });
    const out = await s.service.findSimilarVideos(new RequestContext(), { video_ref: seed, limit: 10 });
    expect(search).toHaveBeenCalledTimes(4);
    expect(out.coverage).toMatchObject({ candidates_considered: 1, search_pages: 4, search_capped: true, complete: false });
    expect(out.data.results.map(v => v.video_id)).toEqual(["vid002AAAAA"]);
  });

  it("uses declared audio language first, excludes unknown language and never pads with zero matches (FR-1.3/1.5)", async () => {
    const s = setup([video(seed, "en"), video("vid002AAAAA", "en-GB"), video("vid003AAAAA"),
      { ...video("vid004AAAAA", "es"), snippet: { ...video("vid004AAAAA", "es").snippet, defaultLanguage: "en" } }, video("vid005AAAAA", "en")]);
    vi.spyOn(s.provider, "searchVideos").mockResolvedValue({ ids: ["vid002AAAAA", "vid003AAAAA", "vid004AAAAA", "vid005AAAAA", "vid006AAAAA"] });
    s.worker.rank = async (_q, docs) => docs.map(d => ({ id: d.id, score: d.id === "vid005AAAAA" ? 0 : 0.7, terms: ["python"] }));
    const ctx = new RequestContext();
    const out = await s.service.findSimilarVideos(ctx, { video_ref: seed, limit: 10, language: "en" });
    expect(out.data.results.map(v => v.video_id)).toEqual(["vid002AAAAA"]);
    expect(out.coverage).toMatchObject({ candidates_considered: 5, unavailable: 1, excluded_language: 2, excluded_zero_score: 1, returned: 1 });
    expect(ctx.warnings.join(" ")).toMatch(/declared metadata/);
    expect(ctx.warnings.join(" ")).toMatch(/unrelated videos were not added/);
  });

  it("keeps ID tie order and reports missing metadata without inventing durations (FR-1.3/1.4)", async () => {
    const s = setup([video(seed), { id: "vid002AAAAA" }, video("vid003AAAAA")]);
    vi.spyOn(s.provider, "searchVideos").mockResolvedValue({ ids: ["vid003AAAAA", "vid002AAAAA", "vid002AAAAA"] });
    const args = { video_ref: seed, limit: 10 };
    const out = await s.service.findSimilarVideos(new RequestContext(), args);
    expect(out.data.results.map(v => v.video_id)).toEqual(["vid002AAAAA", "vid003AAAAA"]);
    expect(out.data.results[0]).toMatchObject({ title: "", duration_seconds: null, channel_id: null, language: null,
      url: "https://www.youtube.com/watch?v=vid002AAAAA", score: 0.5, matched_terms: ["python"] });
    expect(out.data.results[0]!.reason).toMatch(/metadata/);
    expect((await s.service.findSimilarVideos(new RequestContext(), args)).data.results).toEqual(out.data.results);
  });

  it("returns INSUFFICIENT_DATA for an empty seed without searching (FR-1.3)", async () => {
    const s = setup([{ id: seed }]);
    s.worker.keywords = async () => [];
    const search = vi.spyOn(s.provider, "searchVideos");
    await expect(s.service.findSimilarVideos(new RequestContext(), { video_ref: seed, limit: 10 })).rejects.toMatchObject({ code: "INSUFFICIENT_DATA" });
    expect(search).not.toHaveBeenCalled();
  });

  it("distinguishes malformed references from unavailable seeds before searching (FR-1.1)", async () => {
    const s = setup([]);
    const reads = vi.spyOn(s.provider, "videosList");
    const search = vi.spyOn(s.provider, "searchVideos");
    await expect(s.service.findSimilarVideos(new RequestContext(), { video_ref: "https://evil.example/watch?v=vid001AAAAA", limit: 10 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(reads).not.toHaveBeenCalled();
    await expect(s.service.findSimilarVideos(new RequestContext(), { video_ref: seed, limit: 10 })).rejects.toMatchObject({ code: "VIDEO_UNAVAILABLE" });
    expect(search).not.toHaveBeenCalled();
  });

  it.each([ErrorCode.QUOTA_EXCEEDED, ErrorCode.SERVICE_UNAVAILABLE])("propagates %s instead of claiming empty successful results", async code => {
    const s = setup();
    vi.spyOn(s.provider, "searchVideos").mockRejectedValue(new AppError(code, "Controlled failure"));
    await expect(s.service.findSimilarVideos(new RequestContext(), { video_ref: seed, limit: 10 })).rejects.toMatchObject({ code });
  });
});
