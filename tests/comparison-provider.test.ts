import { describe, expect, it } from "vitest";
import * as refs from "../src/core/refs.js";
import { YouTubeApiProvider } from "../src/providers/youtubeApi.js";
import { QuotaService } from "../src/quota/service.js";
import { MemoryQuotaBackend } from "../src/quota/backend.js";
import { validYouTubeResponse } from "../src/providers/responseValidation.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";

it("parses only supported playlist references", () => {
  expect(refs.parsePlaylistRef("PLtest")).toBe("PLtest");
  expect(refs.parsePlaylistRef("https://www.youtube.com/playlist?list=PLtest")).toBe("PLtest");
  for (const value of ["https://evil.example/playlist?list=PLtest", "https://user@youtube.com/playlist?list=PLtest", "https://youtube.com:8080/playlist?list=PLtest", "bad ref", "https://youtube.com/watch?v=vid001AAAAA"]) {
    expect(() => refs.parsePlaylistRef(value)).toThrow();
  }
});
it("reads public playlist metadata and preserves missing raw entry slots", async () => {
  const urls: URL[] = [];
  const provider = new YouTubeApiProvider("test", async input => {
    const url = new URL(String(input)); urls.push(url);
    return Response.json(url.pathname.endsWith("/playlists") ? { items: [{ id: "PLtest", snippet: { title: "Course" }, contentDetails: { itemCount: 103 } }] } : { items: [{ contentDetails: { videoId: "vid001AAAAA" } }, {}, { contentDetails: { videoId: "vid001AAAAA" } }], nextPageToken: "next", pageInfo: { totalResults: 103 } });
  });
  expect(await provider.playlistsList("PLtest")).toEqual([{ id: "PLtest", snippet: { title: "Course" }, contentDetails: { itemCount: 103 } }]);
  const page = await provider.publicPlaylistItemsList({ playlistId: "PLtest", maxResults: 50 });
  expect(page.itemIds).toEqual(["vid001AAAAA", null, "vid001AAAAA"]);
  expect(page.inspected).toBe(3);
  expect(page.totalResults).toBe(103);
  expect(urls[0]!.searchParams.get("part")).toBe("snippet,contentDetails");
});
it("distinguishes empty public fixture playlists from missing ones", async () => {
  const provider = new FixtureProvider({ videos: [], publicPlaylists: [{ id: "PLempty", snippet: { title: "Empty" }, contentDetails: { itemCount: 0 } }], publicPlaylistItems: { PLempty: [] } });
  expect((await provider.playlistsList("PLempty"))[0]!.snippet!.title).toBe("Empty");
  expect(await provider.playlistsList("PLmissing")).toEqual([]);
});
it("keeps public and account playlist entries separate even for the same ID", async () => {
  const provider = new FixtureProvider({ videos: [], publicPlaylists: [{ id: "PLsame" }, { id: "PLnomap" }], publicPlaylistItems: { PLsame: ["publicAAAAA"] }, account: { playlistItems: { PLsame: ["privateAAAA"], PLnomap: ["hiddenAAAAA"] }, playlistAddedAt: { PLsame: { privateAAAA: "2020-01-01T00:00:00Z" } } } });
  expect((await provider.publicPlaylistItemsList({ playlistId: "PLsame", maxResults: 50 })).ids).toEqual(["publicAAAAA"]);
  expect((await provider.publicPlaylistItemsList({ playlistId: "PLnomap", maxResults: 50 })).ids).toEqual([]);
  const account = await provider.playlistItemsList({ playlistId: "PLsame", maxResults: 50 });
  expect(account.ids).toEqual(["privateAAAA"]);
  expect(account.entries).toEqual([{ id: "privateAAAA", addedAt: "2020-01-01T00:00:00Z" }]);
});
it("preserves every malformed wire slot without accepting corrupt response envelopes", async () => {
  const provider = new YouTubeApiProvider("test", new QuotaService(new MemoryQuotaBackend()).wrapFetch(async () => Response.json({ items: [{ contentDetails: { videoId: "vid001AAAAA" } }, null, { contentDetails: "bad" }, { contentDetails: { videoId: 123 } }, { contentDetails: { videoId: "vid002AAAAA" } }] })));
  const page = await provider.publicPlaylistItemsList({ playlistId: "PLtest", maxResults: 50 });
  expect(page.itemIds).toEqual(["vid001AAAAA", null, null, null, "vid002AAAAA"]);
  expect(page.inspected).toBe(5);
});

it("rejects malformed envelopes and keeps non-playlist metadata validation strict", () => {
  expect(validYouTubeResponse({ items: "invalid" }, "playlistItems")).toBe(false);
  expect(validYouTubeResponse({ items: [null] }, "videos")).toBe(false);
  expect(validYouTubeResponse({ items: [null] }, "playlistItems")).toBe(true);
});
