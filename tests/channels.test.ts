import { describe, expect, it, vi } from "vitest";
import { parseChannelRef } from "../src/core/refs.js";
import { RequestContext } from "../src/core/context.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { YouTubeApiProvider } from "../src/providers/youtubeApi.js";
import type { ChannelProvider, RawChannel, RawVideo } from "../src/providers/types.js";
import { ChannelDiscoveryService } from "../src/services/channels.js";
import type { Scorer } from "../src/worker/scoringClient.js";

const seed = "UCfixturepyacademyxxxxxx";
const other = "UCfixturedatalabxxxxxxxx";
const channel = (id: string, title = "python programming"): RawChannel => ({
  id, snippet: { title, description: "python programming lessons", customUrl: `@${id}` },
  contentDetails: { relatedPlaylists: { uploads: `UU${id.slice(2)}` } },
});
const video = (id: string, channelId = seed): RawVideo => ({
  id, snippet: { title: "python functions", description: "programming lessons", channelId }, status: { privacyStatus: "public" },
});
const scorer = (): Scorer => ({
  version: { preprocess: "test", scoring: "test", sklearn: "test" }, ready: () => true,
  keywords: async (text) => text.trim() ? ["python"] : [],
  rank: async (_q, docs) => docs.map((d) => ({ id: d.id, score: d.text.trim() ? 0.5 : 0, terms: ["python"] })),
});
const fixture = () => new FixtureProvider({
  channels: [channel(seed), channel(other)], videos: [video("vid001AAAAA"), video("vid002AAAAA", other)],
  uploadPlaylists: { [`UU${seed.slice(2)}`]: ["vid001AAAAA"], [`UU${other.slice(2)}`]: ["vid002AAAAA"] },
});

describe("FR-2.1 channel references", () => {
  it.each([seed, `https://youtube.com/channel/${seed}`, `https://www.youtube.com/channel/${seed}/videos?view=0`])(
    "parses channel ID form %s", (raw) => expect(parseChannelRef(raw)).toEqual({ id: seed }),
  );
  it.each(["@pyacademy", "https://youtube.com/@pyacademy", "https://m.youtube.com/@pyacademy/videos", " https://www.youtube.com/@pyacademy/ "])(
    "parses handle form %s", (raw) => expect(parseChannelRef(raw)).toEqual({ forHandle: "@pyacademy" }),
  );
  it("accepts percent-encoded international handles", () => {
    expect(parseChannelRef("https://youtube.com/@%E0%A4%B6%E0%A4%BF%E0%A4%95%E0%A5%8D%E0%A4%B7%E0%A4%BE")).toEqual({ forHandle: "@शिक्षा" });
  });
  it.each(["@python.", "@python-", "@python_", "@python·", "@a", "@ab", "@あ", "@" + "学".repeat(11)])(
    "rejects malformed handle shape %s before lookup", (raw) => expect(() => parseChannelRef(raw)).toThrow(expect.objectContaining({ code: "INVALID_INPUT" })),
  );
  it.each(["@学", "@한", "@あい", "@አበ", "@py.thon", "@शिक्षा"])(
    "preserves supported international handle form %s", (raw) => expect(parseChannelRef(raw)).toEqual({ forHandle: raw }),
  );
  it.each(["", "UCshort", "name", "@", "../secret", "javascript:alert(1)", "https://evil.com/@python", "https://youtube.com.evil.com/@python", "https://youtube.com/user/python", "https://youtube.com/c/python", "https://youtube.com/@python/../../secret", "https://youtube.com/@%ZZ", "https://youtube.com/@py%2Fhack", `https://youtube.com/channel/${seed}junk`, "@" + "a".repeat(2049)])(
    "rejects unsafe or unsupported reference %s", (raw) => expect(() => parseChannelRef(raw)).toThrow(expect.objectContaining({ code: "INVALID_INPUT" })),
  );
});

describe("FR-2 provider contracts", () => {
  it("uses channels.list for IDs and handles without statistics", async () => {
    const urls: URL[] = [];
    const p = new YouTubeApiProvider("fake-test-key", async (input) => {
      urls.push(new URL(String(input))); return Response.json({ items: [channel(seed)] });
    });
    expect((await p.channelsList({ id: seed }))[0]?.id).toBe(seed);
    await p.channelsList({ forHandle: "@pyacademy" });
    expect(urls[0]?.pathname).toBe("/youtube/v3/channels");
    expect(urls[0]?.searchParams.get("id")).toBe(seed);
    expect(urls[0]?.searchParams.get("forHandle")).toBeNull();
    expect(urls[1]?.searchParams.get("forHandle")).toBe("@pyacademy");
    expect(urls[1]?.searchParams.get("id")).toBeNull();
    expect(urls[0]?.searchParams.get("part")).toBe("snippet,contentDetails");
  });
  it("uses channel search and uploads playlist pagination", async () => {
    const urls: URL[] = [];
    const p = new YouTubeApiProvider("fake-test-key", async (input) => {
      const u = new URL(String(input)); urls.push(u);
      return Response.json(u.pathname.endsWith("/search")
        ? { items: [{ id: { channelId: other } }, { id: {} }], nextPageToken: "next" }
        : { items: [{ contentDetails: { videoId: "vid001AAAAA" } }, {}], nextPageToken: "more" });
    });
    expect(await p.searchChannels({ q: "python", maxResults: 20, pageToken: "p2" })).toEqual({ ids: [other], nextPageToken: "next" });
    expect(await p.playlistItemsList({ playlistId: "UUtest", maxResults: 10, pageToken: "u2" })).toEqual({ ids: ["vid001AAAAA"], nextPageToken: "more" });
    expect(urls[0]?.searchParams.get("type")).toBe("channel");
    expect(urls[0]?.searchParams.get("pageToken")).toBe("p2");
    expect(urls[1]?.pathname).toBe("/youtube/v3/playlistItems");
    expect(urls[1]?.searchParams.get("playlistId")).toBe("UUtest");
    expect(urls[1]?.searchParams.get("maxResults")).toBe("10");
    expect(urls[1]?.searchParams.get("pageToken")).toBe("u2");
  });
  it("resolves fixture handles case-insensitively and pages channels/uploads offline", async () => {
    const p = fixture();
    expect((await p.channelsList({ forHandle: `@${seed.toUpperCase()}` }))[0]?.id).toBe(seed);
    const first = await p.searchChannels({ q: "python", maxResults: 1 });
    const second = await p.searchChannels({ q: "python", maxResults: 1, pageToken: first.nextPageToken });
    expect(new Set([...first.ids, ...second.ids]).size).toBe(2);
    expect((await p.playlistItemsList({ playlistId: `UU${seed.slice(2)}`, maxResults: 10 })).ids).toEqual(["vid001AAAAA"]);
  });
});

describe("FR-2 profiles and discovery", () => {
  it("resolves equivalent seed references and returns evidence with stable ties", async () => {
    const p = fixture();
    const s = new ChannelDiscoveryService(p, scorer(), 4);
    const a = await s.findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    const b = await s.findSimilarChannels(new RequestContext(), { channel_ref: `@${seed}`, limit: 10 });
    expect(a).toEqual(b);
    expect(a.data.results).toMatchObject([{ channel_id: other, score: 0.5, matched_terms: ["python"], sample_size: 1, url: `https://www.youtube.com/channel/${other}` }]);
    expect(a.coverage).toMatchObject({ candidates_considered: 1, returned: 1, search_capped: false });
  });
  it("distinguishes malformed input from missing channel and makes no call on invalid input", async () => {
    const p = fixture(); const read = vi.spyOn(p, "channelsList");
    const s = new ChannelDiscoveryService(p, scorer(), 4);
    await expect(s.findSimilarChannels(new RequestContext(), { channel_ref: "bad", limit: 10 })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(read).not.toHaveBeenCalled();
    await expect(s.findSimilarChannels(new RequestContext(), { channel_ref: "@missing", limit: 10 })).rejects.toMatchObject({ code: "CHANNEL_UNAVAILABLE" });
  });
  it("samples only the first ten unique upload entries and reports unavailable evidence", async () => {
    const p = fixture();
    const list = vi.spyOn(p, "playlistItemsList").mockResolvedValue({ ids: ["vid001AAAAA", "vid001AAAAA", "missing", ...Array.from({ length: 12 }, (_, i) => `missing${i}`)], nextPageToken: "next" });
    const rank = vi.spyOn(scorer(), "rank");
    const sc = scorer(); sc.rank = rank;
    const out = await new ChannelDiscoveryService(p, sc, 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(list.mock.calls.every(([args]) => args.maxResults === 10 && !args.pageToken)).toBe(true);
    expect(out.data.seed).toMatchObject({ sample_size: 1, uploads_examined: 10, unavailable_uploads: 8, duplicate_uploads: 1, uploads_capped: true });
    expect(out.data.seed.missing_evidence).toContain("unavailable_uploads");
    expect(out.data.seed.missing_evidence).toContain("upload_sample_limited");
  });
  it("uses channel/upload text, excludes nonpublic or wrong-channel uploads, and ignores popularity", async () => {
    const p = fixture();
    vi.spyOn(p, "playlistItemsList").mockResolvedValue({ ids: ["public", "private", "foreign"] });
    vi.spyOn(p, "videosList").mockResolvedValue([
      video("public"), { ...video("private"), status: { privacyStatus: "private" } }, video("foreign", "UCforeignxxxxxxxxxxxxxxx"),
    ]);
    const sc = scorer(); const rank = vi.spyOn(sc, "rank");
    const out = await new ChannelDiscoveryService(p, sc, 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(out.data.seed.sample_size).toBe(1);
    expect(out.data.seed.unavailable_uploads).toBe(2);
    expect(rank.mock.calls[0]?.[0]).toContain("python functions");
    expect(rank.mock.calls[0]?.[0]).not.toContain("subscriberCount");
  });
  it("caps discovery at 20 unique candidates and excludes seed/duplicates", async () => {
    const p = fixture();
    const candidates = Array.from({ length: 30 }, (_, i) => `UC${String(i).padStart(22, "0")}`);
    vi.spyOn(p, "searchChannels").mockResolvedValue({ ids: [seed, candidates[0]!, candidates[0]!, ...candidates], nextPageToken: "more" });
    vi.spyOn(p, "channelsList").mockImplementation(async (ref) => "id" in ref ? ref.id.split(",").map((id) => channel(id)) : []);
    const out = await new ChannelDiscoveryService(p, scorer(), 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 25 });
    expect(out.data.results).toHaveLength(20);
    expect(new Set(out.data.results.map((c) => c.channel_id)).size).toBe(20);
    expect(out.data.results.some((c) => c.channel_id === seed)).toBe(false);
    expect(out.data.results.map((c) => c.channel_id)).toEqual(candidates.slice(0, 20));
    expect(out.coverage.search_capped).toBe(true);
  });
  it.each([1, 4, 99])("stops repeated seed-only pages at configured cap %s (maximum four)", async (pages) => {
    const p = fixture(); const search = vi.spyOn(p, "searchChannels").mockResolvedValue({ ids: [seed, seed], nextPageToken: "again" });
    const out = await new ChannelDiscoveryService(p, scorer(), pages).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(search).toHaveBeenCalledTimes(Math.min(pages, 4));
    expect(out.coverage).toMatchObject({ candidates_considered: 0, search_pages: Math.min(pages, 4), search_capped: true });
    expect(out.data.results).toEqual([]);
  });
  it("omits unavailable, empty and zero-match candidates with exclusion counts", async () => {
    const p = fixture();
    vi.spyOn(p, "searchChannels").mockResolvedValue({ ids: ["missing", "empty", other] });
    vi.spyOn(p, "channelsList").mockImplementation(async (ref) => "id" in ref && ref.id === seed ? [channel(seed)] : [{ id: "empty" }, channel(other)]);
    const sc = scorer(); sc.rank = async (_q, docs) => docs.map((d) => ({ id: d.id, score: 0, terms: [] }));
    const out = await new ChannelDiscoveryService(p, sc, 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(out.data.results).toEqual([]);
    expect(out.coverage).toMatchObject({ unavailable: 1, excluded_unscorable: 1, excluded_zero_score: 1, returned: 0 });
  });
  it("returns insufficient data for a seed with no usable terms", async () => {
    const p = fixture(); const search = vi.spyOn(p, "searchChannels");
    const sc = scorer(); sc.keywords = async () => [];
    await expect(new ChannelDiscoveryService(p, sc, 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 })).rejects.toMatchObject({ code: "INSUFFICIENT_DATA" });
    expect(search).not.toHaveBeenCalled();
  });
  it("counts punctuation and stopword-only candidate profiles as unscorable", async () => {
    const p = fixture();
    vi.spyOn(p, "searchChannels").mockResolvedValue({ ids: ["punctuation", "stopwords"] });
    vi.spyOn(p, "channelsList").mockImplementation(async (ref) => "id" in ref && ref.id === seed
      ? [channel(seed)] : [{ id: "punctuation", snippet: { title: "!!!" } }, { id: "stopwords", snippet: { title: "the and" } }]);
    const sc = scorer();
    sc.keywords = async (text) => ["!!!", "the and"].includes(text) ? [] : ["python"];
    sc.rank = async (_q, docs) => docs.map((d) => ({ id: d.id, score: 0, terms: [] }));
    const out = await new ChannelDiscoveryService(p, sc, 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(out.coverage).toMatchObject({ excluded_unscorable: 2, excluded_zero_score: 0 });
    expect(out.data.results).toEqual([]);
  });
  it("reports missing uploads evidence without pretending the profile is complete", async () => {
    const p = fixture(); vi.spyOn(p, "channelsList").mockResolvedValue([{ id: seed, snippet: { title: "python" } }]);
    vi.spyOn(p, "searchChannels").mockResolvedValue({ ids: [] });
    const out = await new ChannelDiscoveryService(p, scorer(), 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(out.data.seed).toMatchObject({ sample_size: 0, missing_evidence: ["channel_description", "uploads_playlist", "accessible_uploads"] });
    expect(out.coverage.complete).toBe(false);
  });
  it("reports inaccessible playlists but propagates network/quota failures", async () => {
    const p = fixture(); const uploads = vi.spyOn(p, "playlistItemsList");
    uploads.mockRejectedValue(new AppError(ErrorCode.PROVIDER_FAILURE, "unavailable", { reason: "playlistNotFound" }));
    const out = await new ChannelDiscoveryService(p, scorer(), 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 });
    expect(out.data.seed.missing_evidence).toContain("uploads_unavailable");
    uploads.mockRejectedValue(new AppError(ErrorCode.PROVIDER_FAILURE, "quota", { reason: "quotaExceeded" }));
    await expect(new ChannelDiscoveryService(p, scorer(), 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 })).rejects.toMatchObject({ reason: "quotaExceeded" });
  });
  it("propagates worker failures", async () => {
    const sc = scorer(); sc.rank = async () => { throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, "worker stopped"); };
    await expect(new ChannelDiscoveryService(fixture(), sc, 4).findSimilarChannels(new RequestContext(), { channel_ref: seed, limit: 10 })).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
  });
});
