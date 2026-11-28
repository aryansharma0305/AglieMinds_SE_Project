import { describe, expect, it } from "vitest";
import { YouTubeAccountProvider } from "../src/providers/accountProvider.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { loadEnv } from "../src/config/env.js";
import { YouTubeApiProvider } from "../src/providers/youtubeApi.js";
import { errorResult } from "../src/core/result.js";
import { RequestContext } from "../src/core/context.js";

describe("FR-3 authorised account adapter", () => {
  it("uses bearer authentication and the specified account filters, never token query parameters", async () => {
    const calls: { url: URL; init?: RequestInit }[] = [];
    const transport: typeof fetch = async (input, init) => {
      calls.push({ url: new URL(String(input)), init });
      return Response.json({ items: [], nextPageToken: "next" });
    };
    const provider = new YouTubeAccountProvider(() => "test-access", transport);
    expect(await provider.likedVideosList({ maxResults: 50, pageToken: "page2" })).toEqual({ items: [], nextPageToken: "next" });
    await provider.subscriptionsList({ maxResults: 25 });
    await provider.ownedPlaylistsList({ maxResults: 5 });
    await provider.playlistItemsList({ playlistId: "PL_owned", maxResults: 50 });
    expect(calls.map((c) => c.url.pathname.split("/").at(-1))).toEqual(["videos", "subscriptions", "playlists", "playlistItems"]);
    expect(calls[0]!.url.searchParams.get("myRating")).toBe("like");
    expect(calls[0]!.url.searchParams.get("pageToken")).toBe("page2");
    expect(calls[1]!.url.searchParams.get("mine")).toBe("true");
    expect(calls[2]!.url.searchParams.get("mine")).toBe("true");
    expect(calls[3]!.url.searchParams.get("playlistId")).toBe("PL_owned");
    for (const call of calls) {
      expect(new Headers(call.init?.headers).get("authorization")).toBe("Bearer test-access");
      expect(call.url.href).not.toContain("test-access");
      expect(call.url.searchParams.has("key")).toBe(false);
    }
  });

  it("extracts channel and video IDs from real API shapes", async () => {
    const transport: typeof fetch = async (input) => Response.json(String(input).includes("subscriptions")
      ? { items: [{ snippet: { resourceId: { channelId: "UC_python" }, title: "Python", description: "coding" } }] }
      : { items: [{ contentDetails: { videoId: "video1" } }], nextPageToken: "more" });
    const p = new YouTubeAccountProvider(() => "test-access", transport);
    expect(await p.subscriptionsList({ maxResults: 50 })).toEqual({ items: [{ id: "UC_python", snippet: { title: "Python", description: "coding" } }], nextPageToken: undefined });
    expect(await p.playlistItemsList({ playlistId: "PL1", maxResults: 50 })).toEqual({ ids: ["video1"], nextPageToken: "more" });
  });

  it("blocks missing or expired login with safe recovery guidance", async () => {
    const missing = new YouTubeAccountProvider(() => undefined, async () => { throw new Error("must not fetch"); });
    await expect(missing.likedVideosList({ maxResults: 50 })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    const expired = new YouTubeAccountProvider(() => "test-access", async () => new Response("private error test-access", { status: 401 }));
    await expect(expired.likedVideosList({ maxResults: 50 })).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("sanitises remote failures rather than returning provider body text", async () => {
    const p = new YouTubeAccountProvider(() => "test-access", async () => Response.json({ error: { errors: [{ reason: "test-access-private-data" }] } }, { status: 403 }));
    await expect(p.likedVideosList({ maxResults: 50 })).rejects.toMatchObject({ code: "PROVIDER_FAILURE", message: "YouTube account data is unavailable. Check access permissions and retry.", reason: "http_403" });
  });

  it("treats a valid API response without items as an empty source", async () => {
    const p = new YouTubeAccountProvider(() => "test-access", async () => Response.json({ pageInfo: { totalResults: 0 } }));
    expect(await p.likedVideosList({ maxResults: 50 })).toEqual({ items: [], nextPageToken: undefined });
    expect(await p.ownedPlaylistsList({ maxResults: 5 })).toEqual({ items: [], nextPageToken: undefined });
  });

  it("does not expose arbitrary public-provider error text through the MCP envelope", async () => {
    const p = new YouTubeApiProvider("test-key", async () => Response.json({ error: { errors: [{ reason: "private-marker" }] } }, { status: 403 }));
    let failure: unknown;
    try { await p.searchVideos({ q: "python", maxResults: 50 }); } catch (error) { failure = error; }
    const result = errorResult(new RequestContext(), failure);
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).not.toContain("private-marker");
    expect(failure).toMatchObject({ code: "PROVIDER_FAILURE", reason: "http_403" });
  });

  it("omits unsupported maxResults on ID-based public and authorised metadata lookups", async () => {
    const seen: URL[] = [];
    const transport: typeof fetch = async (input) => { seen.push(new URL(String(input))); return Response.json({ items: [] }); };
    await new YouTubeAccountProvider(() => "test-access", transport).videosList(["private1"]);
    await new YouTubeApiProvider("test-key", transport).videosList(["public1"]);
    expect(seen.map((url) => url.searchParams.get("id"))).toEqual(["private1", "public1"]);
    expect(seen.every((url) => !url.searchParams.has("maxResults"))).toBe(true);
  });

  it("preserves documented source-specific unavailable reasons", async () => {
    const p = new YouTubeAccountProvider(() => "test-access", async () => Response.json({ error: { errors: [{ reason: "subscriptionForbidden" }] } }, { status: 403 }));
    await expect(p.subscriptionsList({ maxResults: 50 })).rejects.toMatchObject({ reason: "subscriptionForbidden" });
  });
});

describe("FR-3 synthetic account fixtures", () => {
  it("pages account sources without falling back to public uploads", async () => {
    const p = new FixtureProvider({ videos: [{ id: "a" }, { id: "b" }], account: {
      likedVideoIds: ["b", "a"], subscriptions: [{ id: "channel" }], playlists: [{ id: "PL1", snippet: { title: "My list" } }],
      playlistItems: { PL1: ["a", "b"] },
    } });
    expect(await p.likedVideosList({ maxResults: 1 })).toEqual({ items: [{ id: "b" }], nextPageToken: "1" });
    expect((await p.likedVideosList({ maxResults: 1, pageToken: "1" })).items).toEqual([{ id: "a" }]);
    expect((await p.subscriptionsList({ maxResults: 50 })).items).toEqual([{ id: "channel" }]);
    expect((await p.ownedPlaylistsList({ maxResults: 5 })).items[0]!.id).toBe("PL1");
    expect(await p.playlistItemsList({ playlistId: "PL1", maxResults: 1 })).toEqual({ ids: ["a"], nextPageToken: "1" });
    const empty = new FixtureProvider({ videos: [{ id: "a" }] });
    expect((await empty.likedVideosList({ maxResults: 50 })).items).toEqual([]);
  });
});

describe("live account transport boundary", () => {
  it("rejects exposing the shared account token through a non-loopback HTTP server", () => {
    expect(() => loadEnv({ YOUTUBE_PROVIDER: "live", YOUTUBE_API_KEY: "test-key", YOUTUBE_ACCESS_TOKEN: "test-access", MCP_TRANSPORT: "http", MCP_HTTP_HOST: "0.0.0.0" })).toThrow(/loopback/i);
  });
  it("keeps local HTTP and public-data-only servers available", () => {
    expect(loadEnv({ YOUTUBE_PROVIDER: "live", YOUTUBE_API_KEY: "test-key", YOUTUBE_ACCESS_TOKEN: "test-access", MCP_TRANSPORT: "http", MCP_HTTP_HOST: "127.0.0.1" }).MCP_HTTP_HOST).toBe("127.0.0.1");
    expect(loadEnv({ MCP_TRANSPORT: "http", MCP_HTTP_HOST: "0.0.0.0" }).MCP_HTTP_HOST).toBe("0.0.0.0");
  });
});
