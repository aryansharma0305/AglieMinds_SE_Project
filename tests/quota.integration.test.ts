import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { createClient } from "redis";
import { MongoClient } from "mongodb";
import { PersistentQuotaBackend, projectPrefix } from "../src/quota/persistentBackend.js";
import { pacificDay } from "../src/quota/backend.js";
import { QuotaService } from "../src/quota/service.js";
import { RequestContext } from "../src/core/context.js";
import { DISPATCH, FENCE } from "../src/quota/redisScripts.js";

const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6389";
const mongoUrl = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27029";
const open: { close(): Promise<unknown> }[] = [];
const make = (project = `test-${randomUUID()}`, limits = { general: 8000, search: 80 }) => {
  const backend = new PersistentQuotaBackend({ project, redisUrl, mongoUrl, database: "youtube_quota_tests", limits }); open.push(backend); return { backend, project };
};
afterEach(async () => { await Promise.allSettled(open.splice(0).map((client) => client.close())); });

describe.skipIf(process.env.RUN_QUOTA_INTEGRATION !== "1")("FR-8 real Redis AOF and Mongo journal", () => {
  it("fences tickets from before a recovery without letting them re-block the rebuilt ledger", async () => {
    const { backend: old, project } = make();
    const stale = await old.reserve({ general: 1, search: 0 }, "before");
    const redis = createClient({ url: redisUrl }); redis.on("error", () => {}); await redis.connect();
    try { await redis.del(`${projectPrefix(project)}:quota:${pacificDay().day}`); } finally { redis.destroy(); }
    const { backend: other } = make(project);
    const fresh = await other.reserve({ general: 1, search: 0 }, "after-loss");
    await expect(old.dispatch(stale, { general: 1, search: 0 }, "videos", "stale", Date.now() + 5000)).rejects.toMatchObject({ code: "QUOTA_UNCERTAIN" });
    await other.dispatch(fresh, { general: 1, search: 0 }, "videos", "fresh", Date.now() + 5000);
    expect((await other.status()).ready).toBe(true);
    expect((await old.status()).ready).toBe(true);
  }, 15000);
  it("recovers by itself after a Redis restart or a blocked ledger, without manual quota:recover", async () => {
    const { backend, project } = make();
    await backend.release(await backend.reserve({ general: 1, search: 0 }, "warm"));
    const mongo = new MongoClient(mongoUrl); await mongo.connect();
    try {
      const days = mongo.db("youtube_quota_tests").collection<{ _id: string }>("quota_days");
      const id = `${project}:${pacificDay().day}`;
      await days.updateOne({ _id: id }, { $set: { runId: "previous-redis-process" } });
      expect((await backend.status()).ready).toBe(true);
      await days.updateOne({ _id: id }, { $set: { state: "blocked" } });
      await backend.release(await backend.reserve({ general: 1, search: 0 }, "after-block"));
      await days.updateOne({ _id: id }, { $set: { state: "recovering", leaseUntil: 0 } });
      expect((await backend.status()).remaining).toEqual({ general: 8000, search: 80 });
    } finally { await mongo.close(); }
  }, 15000);
  it("initialises a new daily ledger safely when two instances arrive together", async () => {
    const { backend: a, project } = make(); const { backend: b } = make(project);
    const tickets = await Promise.all([a.reserve({ general: 1, search: 0 }, "cold-a"), b.reserve({ general: 1, search: 0 }, "cold-b")]);
    expect((await a.status()).ready).toBe(true);
    await a.release(tickets[0]!); await b.release(tickets[1]!);
    expect((await b.status()).remaining).toEqual({ general: 8000, search: 80 });
  }, 15000);

  it("checks the reset deadline at Redis admission before charging yesterday's ticket", async () => {
    const { backend, project } = make();
    const ticket = await backend.reserve({ general: 1, search: 0 }, "midnight");
    const redis = createClient({ url: redisUrl }); redis.on("error", () => {}); await redis.connect();
    try {
      const result = await redis.eval(DISPATCH, { keys: [`${projectPrefix(project)}:quota:${ticket.day}`, `${projectPrefix(project)}:ticket:${ticket.id}`, `${projectPrefix(project)}:rate`], arguments: [ticket.epoch, "1", "0", randomUUID(), String(Date.now() - 100)] });
      expect(result).toEqual(["error", "day_changed"]);
      expect(await redis.hGet(`${projectPrefix(project)}:ticket:${ticket.id}`, "general")).toBe("1");
    } finally { redis.destroy(); }
    await backend.release(ticket);
  });
  it("atomically reserves both buckets across two clients without partial debit", async () => {
    const { backend: a, project } = make(undefined, { general: 2, search: 1 });
    expect((await a.status()).ready).toBe(true);
    const { backend: b } = make(project, { general: 2, search: 1 });
    expect((await b.status()).ready).toBe(true);
    const attempts = await Promise.allSettled(Array.from({ length: 10 }, (_, i) => (i % 2 ? a : b).reserve({ general: 1, search: 1 }, `request-${i}`)));
    expect(attempts.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await a.status()).remaining).toEqual({ general: 1, search: 0 });
    const ticket = (attempts.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof a.reserve>>>).value;
    await a.release(ticket);
    expect((await b.status()).remaining).toEqual({ general: 2, search: 1 });
  }, 15000);

  it("rebuilds lost Redis state from the journal, conservatively charging uncompleted reservations", async () => {
    const { backend, project } = make();
    const ticket = await backend.reserve({ general: 100, search: 2 }, "before-loss");
    await backend.dispatch(ticket, { general: 1, search: 0 }, "videos", "before-loss", Date.now() + 5000);
    const redis = createClient({ url: redisUrl }); redis.on("error", () => {}); await redis.connect();
    try { await redis.del(`${projectPrefix(project)}:quota:${pacificDay().day}`); } finally { redis.destroy(); }
    expect(await backend.status()).toMatchObject({ ready: true, remaining: { general: 7900, search: 78 } });
    await expect(backend.release(ticket)).rejects.toMatchObject({ code: "QUOTA_UNCERTAIN" });
    const next = await backend.reserve({ general: 1, search: 0 }, "after-recovery");
    await backend.release(next);
    expect((await backend.status()).remaining).toEqual({ general: 7900, search: 78 });
  }, 15000);

  it("journals all attempts and limits six concurrent dispatches to five per rolling second", async () => {
    const { backend, project } = make();
    const ticket = await backend.reserve({ general: 6, search: 0 }, "rate-test");
    const began = Date.now();
    await Promise.all(Array.from({ length: 6 }, (_, i) => backend.dispatch(ticket, { general: 1, search: 0 }, "videos", `rate-${i}`, began + 6000)));
    expect(Date.now() - began).toBeGreaterThanOrEqual(900);
    const mongo = new MongoClient(mongoUrl); await mongo.connect();
    try { expect(await mongo.db("youtube_quota_tests").collection("quota_intents").countDocuments({ project })).toBe(6); }
    finally { await mongo.close(); }
    await backend.release(ticket);
    expect((await backend.status()).remaining!.general).toBe(7994);
  }, 15000);

  it("uses real shared cache entries without charging hits and releases unused reservation units", async () => {
    const { backend } = make(); const quota = new QuotaService(backend);
    let calls = 0;
    const managed = quota.wrapFetch(async () => { calls++; return Response.json({ items: [{ id: "video" }] }); });
    const first = new RequestContext();
    await first.run(async () => { await quota.reserve({ general: 20, search: 1 }); await managed("https://www.googleapis.com/youtube/v3/videos?id=video"); });
    expect(first.quotaScope.usage).toMatchObject({ consumed: { general: 1, search: 0 }, released: { general: 19, search: 1 }, remaining: { general: 7999, search: 80 } });
    const second = new RequestContext(); await second.run(() => managed("https://www.googleapis.com/youtube/v3/videos?id=video"));
    expect(calls).toBe(1); expect(second.quotaScope.usage.cache_hits).toBe(1);
  }, 15000);

  it("does not dispatch HTTP when the durable journal cannot be reached", async () => {
    const backend = new PersistentQuotaBackend({ project: `offline-${randomUUID()}`, redisUrl, mongoUrl: "mongodb://127.0.0.1:1" }); open.push(backend);
    let calls = 0; const managed = new QuotaService(backend).wrapFetch(async () => { calls++; return Response.json({ items: [] }); });
    await expect(new RequestContext().run(() => managed("https://www.googleapis.com/youtube/v3/videos?id=x"))).rejects.toMatchObject({ code: "QUOTA_UNCERTAIN" });
    expect(calls).toBe(0);
  }, 15000);

  it("rejects a stale recovery fence rather than overwriting newer Redis accounting", async () => {
    const redis = createClient({ url: redisUrl }); redis.on("error", () => {}); await redis.connect();
    const key = `${projectPrefix(`fence-${randomUUID()}`)}:fence-test`;
    try {
      expect(await redis.eval(FENCE, { keys: [key], arguments: ["new", "2"] })).toEqual(["ok"]);
      expect(await redis.eval(FENCE, { keys: [key], arguments: ["old", "1"] })).toEqual(["error", "uncertain"]);
      expect(await redis.hGet(key, "epoch")).toBe("new");
      await redis.del(key);
    } finally { redis.destroy(); }
  });
});
