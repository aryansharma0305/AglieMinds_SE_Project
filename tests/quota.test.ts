import { describe, expect, it } from "vitest";
import { MemoryQuotaBackend, pacificDay, requestCost } from "../src/quota/backend.js";
import { QuotaService } from "../src/quota/service.js";
import { RequestContext } from "../src/core/context.js";
import { YouTubePlaylistWriter } from "../src/providers/playlistWriter.js";

describe("FR-8 cost, reset and atomic budget", () => {
  it("uses separate search/general buckets and rejects unsupported methods", () => {
    expect(requestCost("GET", "search")).toEqual({ general: 0, search: 1 });
    expect(requestCost("POST", "playlistItems")).toEqual({ general: 50, search: 0 });
    expect(() => requestCost("DELETE", "videos")).toThrow();
  });
  it("resets at Pacific midnight across spring and autumn DST changes", () => {
    expect(pacificDay(Date.parse("2026-03-08T08:00:00Z"))).toMatchObject({ day: "2026-03-08", resetAt: Date.parse("2026-03-09T07:00:00Z") });
    expect(pacificDay(Date.parse("2026-11-01T07:00:00Z"))).toMatchObject({ day: "2026-11-01", resetAt: Date.parse("2026-11-02T08:00:00Z") });
  });
  it("reserves both buckets together under concurrent requests and releases unused budget", async () => {
    const b = new MemoryQuotaBackend({ general: 2, search: 1 });
    const attempts = await Promise.allSettled([b.reserve({ general: 2, search: 1 }, "a"), b.reserve({ general: 1, search: 1 }, "b")]);
    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const ticket = (attempts.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof b.reserve>>>).value;
    await b.release(ticket);
    expect((await b.status()).remaining).toEqual({ general: 2, search: 1 });
  });
});

describe("FR-8 live transport policy with fake upstream", () => {
  it("keeps a dispatched POST uncertain when its overall deadline expires", async () => {
    const ctx = new RequestContext();
    const managed = new QuotaService(new MemoryQuotaBackend()).wrapFetch(async () => {
      ctx.quotaScope.deadline = Date.now() - 1;
      throw new TypeError("response lost after possible write");
    });
    await expect(ctx.run(() => managed("https://www.googleapis.com/youtube/v3/playlists", { method: "POST" }))).rejects.toMatchObject({ code: "PROVIDER_FAILURE", reason: "network_uncertain" });
  });
  it("does not refresh and automatically replay a POST rejected with 401", async () => {
    let requests = 0, refreshes = 0;
    const managed = new QuotaService(new MemoryQuotaBackend()).wrapFetch(async () => { requests++; return new Response("", { status: 401 }); });
    const writer = new YouTubePlaylistWriter({ accessToken: async () => "test-token", refreshAfterRejection: async () => { refreshes++; return "new-token"; } }, managed);
    await expect(new RequestContext().run(() => writer.insertPlaylist({ title: "test", description: "", privacyStatus: "private" }))).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(requests).toBe(1); expect(refreshes).toBe(0);
  });
  it("does not multiply three read attempts through a second token-refresh retry loop", async () => {
    let requests = 0;
    const quota = new QuotaService(new MemoryQuotaBackend(), { sleep: async () => {}, random: () => 0 });
    const managed = quota.wrapFetch(async () => { requests++; return requests === 3 ? new Response("", { status: 401 }) : requests < 6 ? new Response("", { status: 503 }) : Response.json({ items: [] }); });
    const writer = new YouTubePlaylistWriter({ accessToken: async () => "test", refreshAfterRejection: async () => "refreshed" }, managed);
    await writer.getPlaylist("PLtest").catch(() => undefined);
    expect(requests).toBe(3);
  });
  it("keeps simultaneous reads in one request from spending the same ticket twice", async () => {
    const quota = new QuotaService(new MemoryQuotaBackend());
    let calls = 0;
    const managed = quota.wrapFetch(async () => { calls++; return Response.json({ items: [] }); });
    const ctx = new RequestContext();
    await ctx.run(() => Promise.all(["a", "b", "c"].map((id) => managed(`https://www.googleapis.com/youtube/v3/videos?id=${id}`))));
    expect(calls).toBe(3);
    expect(ctx.quotaScope.usage.consumed.general).toBe(3);
  });
  it("charges failed read attempts and retries twice, while a cache hit is free", async () => {
    const b = new MemoryQuotaBackend();
    let attempts = 0;
    const quota = new QuotaService(b, { sleep: async () => {}, random: () => 0 });
    const fetcher = quota.wrapFetch(async () => ++attempts < 3 ? new Response("", { status: 503 }) : Response.json({ items: [{ id: "v1" }] }));
    const a = new RequestContext();
    await a.run(async () => { expect((await fetcher("https://www.googleapis.com/youtube/v3/videos?id=v1")).ok).toBe(true); });
    expect(a.quotaScope.usage.consumed).toEqual({ general: 3, search: 0 });
    const c = new RequestContext();
    await c.run(() => fetcher("https://www.googleapis.com/youtube/v3/videos?id=v1"));
    expect(attempts).toBe(3);
    expect(c.quotaScope.usage.cache_hits).toBe(1);
    expect(c.quotaScope.usage.consumed.general).toBe(0);
  });
  it("does not replay writes, and honours Retry-After within the request deadline", async () => {
    let writes = 0;
    const waits: number[] = [];
    const quota = new QuotaService(new MemoryQuotaBackend(), { sleep: async (ms) => { waits.push(ms); }, random: () => 0 });
    const fetcher = quota.wrapFetch(async () => { writes++; return new Response("", { status: 503 }); });
    await new RequestContext().run(() => fetcher("https://www.googleapis.com/youtube/v3/playlists", { method: "POST" }));
    expect(writes).toBe(1);
    let calls = 0;
    const read = quota.wrapFetch(async () => ++calls === 1 ? new Response("", { status: 429, headers: { "Retry-After": "2" } }) : Response.json({ items: [] }));
    await new RequestContext().run(() => read("https://www.googleapis.com/youtube/v3/channels?id=x"));
    expect(waits).toContain(2000);
  });
  it("scopes account caches without saving tokens, and final reads bypass cached metadata", async () => {
    let calls = 0;
    const b = new MemoryQuotaBackend();
    const quota = new QuotaService(b);
    const fetcher = quota.wrapFetch(async () => { calls++; return Response.json({ items: [] }); });
    const url = "https://www.googleapis.com/youtube/v3/playlists?mine=true";
    for (const token of ["alice", "alice", "bob"]) await new RequestContext().run(() => fetcher(url, { headers: { authorization: `Bearer ${token}` } }));
    expect(calls).toBe(2);
    await new RequestContext().run(() => fetcher(url, { headers: { authorization: "Bearer alice" }, cache: "no-store" }));
    expect(calls).toBe(3);
    expect(JSON.stringify([...b.cache.keys()])).not.toMatch(/alice|bob/);
  });
  it("disables the exhausted bucket without retrying quota or missing-channel errors", async () => {
    let calls = 0;
    const quota = new QuotaService(new MemoryQuotaBackend());
    const fetcher = quota.wrapFetch(async () => { calls++; return Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 }); });
    await expect(new RequestContext().run(() => fetcher("https://www.googleapis.com/youtube/v3/search?q=x"))).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    await expect(new RequestContext().run(() => fetcher("https://www.googleapis.com/youtube/v3/search?q=y"))).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(calls).toBe(1);
  });
  it("releases reserved-but-unused units and rejects over-deadline retries", async () => {
    const quota = new QuotaService(new MemoryQuotaBackend());
    const ctx = new RequestContext();
    await ctx.run(() => quota.reserve({ general: 100, search: 2 }));
    expect(ctx.quotaScope.usage.released).toEqual({ general: 100, search: 2 });
    const fetcher = quota.wrapFetch(async () => new Response("", { status: 429, headers: { "Retry-After": "999" } }));
    await expect(new RequestContext().run(() => fetcher("https://www.googleapis.com/youtube/v3/videos?id=x"))).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });
});
