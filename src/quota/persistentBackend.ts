import { createHash, randomUUID } from "node:crypto";
import { createClient } from "redis";
import { MongoClient, type Collection } from "mongodb";
import { AppError, ErrorCode } from "../core/errors.js";
import { assertUnits, COST_VERSION, DEFAULT_LIMITS, pacificDay, quotaError, sleep, type CacheEntry, type QuotaBackend, type QuotaStatus, type Ticket } from "./backend.js";
import type { QuotaUnits } from "./quotaGate.js";
import * as lua from "./redisScripts.js";

export const projectPrefix = (project: string) => `yt:{${createHash("sha256").update(project).digest("hex").slice(0, 24)}}`;
const redisClient = (url: string) => createClient({ url, disableOfflineQueue: true, socket: { connectTimeout: 1500, reconnectStrategy: false } });
interface Day { _id: string; project: string; day: string; epoch: string; fence: number; state: "ready" | "blocked" | "recovering"; leaseUntil: number; runId: string; limits: QuotaUnits; disabled: QuotaUnits }
interface Reservation { _id: string; project: string; day: string; epoch: string; units: QuotaUnits; released: QuotaUnits; state: "pending" | "reserved" | "rejected" | "released"; costVersion: string; expiresAt: Date }
interface Intent { _id: string; reservationId: string; project: string; day: string; resource: string; cost: QuotaUnits; requestId: string; at: Date; expiresAt: Date; cancelled?: boolean }
export interface PersistentOptions { project: string; redisUrl: string; mongoUrl: string; database?: string; limits?: QuotaUnits }
const uncertain = () => new AppError(ErrorCode.QUOTA_UNCERTAIN, "Quota accounting is unavailable or uncertain. Live calls are blocked. Restore Redis/MongoDB and run npm run quota:recover before retrying.");

/** Journal first, Redis atomic accounting second, network dispatch last. Never falls back to memory. */
export class PersistentQuotaBackend implements QuotaBackend {
  private redis: ReturnType<typeof redisClient>;
  private mongo: MongoClient;
  private days: Collection<Day>;
  private reservations: Collection<Reservation>;
  private intents: Collection<Intent>;
  private opening: Promise<void> | null = null;
  private broken = false;
  private runId = "";
  private prefix: string;
  private limits: QuotaUnits;
  constructor(private options: PersistentOptions) {
    this.prefix = projectPrefix(options.project); this.limits = options.limits ?? DEFAULT_LIMITS;
    this.redis = redisClient(options.redisUrl);
    this.redis.on("error", () => { this.broken = true; });
    this.mongo = new MongoClient(options.mongoUrl, { serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500, socketTimeoutMS: 2000, retryWrites: false, writeConcern: { w: "majority", journal: true, wtimeoutMS: 1500 } });
    const db = this.mongo.db(options.database ?? "youtube_intelligence");
    this.days = db.collection<Day>("quota_days"); this.reservations = db.collection<Reservation>("quota_reservations"); this.intents = db.collection<Intent>("quota_intents");
  }
  private key(day: string) { return `${this.prefix}:quota:${day}`; }
  private ticketKey(id: string) { return `${this.prefix}:ticket:${id}`; }
  private async open() {
    if (!this.options.project) throw new AppError(ErrorCode.CONFIGURATION_REQUIRED, "Set YOUTUBE_PROJECT_ID to the Cloud project shared by these credentials before live use.");
    if (!this.opening) this.opening = (async () => {
      await Promise.all([this.redis.connect(), this.mongo.connect()]);
      const [server, persistence] = await Promise.all([this.redis.info("server"), this.redis.info("persistence")]);
      if (!/aof_enabled:1/.test(persistence) || !/aof_last_write_status:ok/.test(persistence)) throw new AppError(ErrorCode.CONFIGURATION_REQUIRED, "Redis AOF must be enabled and healthy before live use. Start compose.quota.yml or configure equivalent persistent services.");
      this.runId = /run_id:([^\r\n]+)/.exec(server)?.[1] ?? "";
      if (!this.runId) throw uncertain();
      await Promise.all([
        this.reservations.createIndex({ project: 1, day: 1 }), this.reservations.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
        this.intents.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
      ]);
    })();
    await this.opening;
  }
  private async block(day: string) {
    if (this.broken) return;
    this.broken = true;
    await this.days.updateOne({ _id: `${this.options.project}:${day}`, state: { $ne: "recovering" } }, { $set: { state: "blocked" } }).catch(() => undefined);
  }
  private async protected<T>(day: string, action: () => Promise<T>): Promise<T> {
    try { return await action(); }
    catch (error) {
      if (error instanceof AppError && [ErrorCode.QUOTA_EXCEEDED, ErrorCode.RATE_LIMITED, ErrorCode.CONFIGURATION_REQUIRED, ErrorCode.DEADLINE_EXCEEDED].includes(error.code as never)) throw error;
      await this.block(day); throw uncertain();
    }
  }
  private async state(day = pacificDay().day): Promise<Day> {
    await this.open();
    if (this.broken) throw uncertain();
    const id = `${this.options.project}:${day}`;
    let state = await this.days.findOne({ _id: id });
    if (!state) {
      try {
        await this.days.insertOne({ _id: id, project: this.options.project, day, epoch: randomUUID(), fence: 0, state: "blocked", leaseUntil: 0, runId: this.runId, limits: this.limits, disabled: { general: 0, search: 0 } });
        await this.recoverDay(day);
      } catch (error) { if (!(error && typeof error === "object" && "code" in error && error.code === 11000)) throw error; }
      state = await this.days.findOne({ _id: id });
    }
    const waitUntil = Date.now() + 2500;
    while (state && state.state !== "ready" && (state.fence === 0 || (state.state === "recovering" && state.leaseUntil > Date.now())) && Date.now() < waitUntil) {
      await sleep(25); state = await this.days.findOne({ _id: id });
    }
    if (!state || state.state !== "ready" || state.runId !== this.runId) throw uncertain();
    if (state.limits.general !== this.limits.general || state.limits.search !== this.limits.search) throw new AppError(ErrorCode.CONFIGURATION_REQUIRED, "All instances of this project must use the same daily quota limits.");
    const [stored, persistence] = await Promise.all([this.redis.hGetAll(this.key(day)), this.redis.info("persistence")]);
    if (stored.epoch !== state.epoch || stored.state !== "ready" || ![stored.general, stored.search].every((n) => Number.isSafeInteger(Number(n)) && Number(n) >= 0) || !/aof_enabled:1/.test(persistence) || !/aof_last_write_status:ok/.test(persistence)) throw uncertain();
    return state;
  }
  private async eval(script: string, keys: string[], args: string[], resetAt: number): Promise<string[]> {
    const result = await this.redis.eval(script, { keys, arguments: args }) as string[];
    if (result[0] === "error") {
      if (result[1] === "quota") throw quotaError(resetAt);
      if (result[1] === "day_changed") throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "The quota day changed. Retry with a new daily budget.");
      throw uncertain();
    }
    return result;
  }
  async reserve(units: QuotaUnits, requestId: string): Promise<Ticket> {
    assertUnits(units); const day = pacificDay();
    return this.protected(day.day, async () => {
      const state = await this.state(day.day);
      if ((["general", "search"] as const).some((k) => units[k] > 0 && state.disabled[k])) throw quotaError(day.resetAt);
      const id = randomUUID();
      await this.reservations.insertOne({ _id: id, project: this.options.project, day: day.day, epoch: state.epoch, units, released: { general: 0, search: 0 }, state: "pending", costVersion: COST_VERSION, expiresAt: new Date(day.resetAt + 7 * 86400_000) });
      try { await this.eval(lua.RESERVE, [this.key(day.day), this.ticketKey(id)], [state.epoch, String(units.general), String(units.search), String(day.resetAt + 2 * 86400_000)], day.resetAt); }
      catch (error) {
        if (error instanceof AppError && error.code === ErrorCode.QUOTA_EXCEEDED) await this.reservations.updateOne({ _id: id }, { $set: { state: "rejected" } });
        throw error;
      }
      await this.reservations.updateOne({ _id: id }, { $set: { state: "reserved" } });
      return { id, epoch: state.epoch, day: day.day, remaining: { ...units } };
    });
  }
  async dispatch(ticket: Ticket, cost: QuotaUnits, resource: string, requestId: string, deadline: number): Promise<string> {
    return this.protected(ticket.day, async () => {
      const day = pacificDay();
      if (ticket.day !== day.day) throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "The quota day changed. Retry the request with a new daily budget.");
      const state = await this.state(ticket.day);
      if (state.epoch !== ticket.epoch) throw uncertain();
      const id = randomUUID();
      // This durable intention precedes every possible HTTP attempt, including failed/retried calls.
      await this.intents.insertOne({ _id: id, reservationId: ticket.id, project: this.options.project, day: ticket.day, resource, cost, requestId, at: new Date(), expiresAt: new Date(Date.now() + 7 * 86400_000) });
      while (true) {
        if (Date.now() >= day.resetAt) throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "The quota day changed. Retry with a new daily budget.");
        if (Date.now() >= deadline) throw new AppError(ErrorCode.RATE_LIMITED, "The five-per-second project rate limit reached this request's deadline.", { retryAfterMs: 1000 });
        const current = await this.state(ticket.day);
        if (current.epoch !== ticket.epoch) throw uncertain();
        if ((["general", "search"] as const).some((k) => cost[k] > 0 && current.disabled[k])) throw quotaError(pacificDay().resetAt);
        const result = await this.eval(lua.DISPATCH, [this.key(ticket.day), this.ticketKey(ticket.id), `${this.prefix}:rate`], [ticket.epoch, String(cost.general), String(cost.search), id, String(day.resetAt)], day.resetAt);
        if (result[0] === "ok") { ticket.remaining = { general: Number(result[1]), search: Number(result[2]) }; return id; }
        const wait = Number(result[1]);
        if (Date.now() + wait >= deadline) throw new AppError(ErrorCode.RATE_LIMITED, "The project rate wait exceeds this request's deadline.", { retryAfterMs: wait });
        await sleep(wait);
      }
    });
  }
  async refund(ticket: Ticket, cost: QuotaUnits, attemptId: string) {
    await this.protected(ticket.day, async () => {
      const result = await this.eval(lua.REFUND, [this.key(ticket.day), this.ticketKey(ticket.id)], [ticket.epoch, String(cost.general), String(cost.search), attemptId], pacificDay().resetAt);
      ticket.remaining = { general: Number(result[1]), search: Number(result[2]) };
      await this.intents.updateOne({ _id: attemptId }, { $set: { cancelled: true } });
    });
  }
  async release(ticket: Ticket): Promise<QuotaUnits> {
    return this.protected(ticket.day, async () => {
      const units = { ...ticket.remaining };
      // Journal the known unused portion first. A failure afterwards blocks calls until fenced recovery.
      await this.reservations.updateOne({ _id: ticket.id, state: "reserved" }, { $set: { state: "released", released: units } });
      await this.eval(lua.RELEASE, [this.key(ticket.day), this.ticketKey(ticket.id)], [ticket.epoch, String(units.general), String(units.search)], pacificDay().resetAt);
      ticket.remaining = { general: 0, search: 0 }; return units;
    });
  }
  async disable(bucket: keyof QuotaUnits) {
    const day = pacificDay().day;
    await this.protected(day, async () => {
      const state = await this.state(day);
      await this.days.updateOne({ _id: state._id }, { $set: { [`disabled.${bucket}`]: 1 } });
      await this.redis.hSet(this.key(day), `disabled_${bucket}`, "1");
    });
  }
  async status(): Promise<QuotaStatus> {
    const day = pacificDay();
    try {
      const state = await this.state(day.day); const used = await this.redis.hGetAll(this.key(day.day));
      return { ready: true, mode: "persistent", cost_version: COST_VERSION, limits: state.limits, disabled: state.disabled, remaining: { general: Math.max(0, state.limits.general - Number(used.general)), search: Math.max(0, state.limits.search - Number(used.search)) }, reset_at: new Date(day.resetAt).toISOString() };
    } catch { return { ready: false, mode: "persistent", cost_version: COST_VERSION, remaining: null, recovery_required: true, reset_at: new Date(day.resetAt).toISOString(), message: "Live calls are blocked. Check persistent services/configuration and run npm run quota:recover after uncertain state." }; }
  }
  async recover() {
    if (this.broken || !this.redis.isReady) {
      if (this.redis.isOpen) this.redis.destroy();
      this.redis = redisClient(this.options.redisUrl); this.redis.on("error", () => { this.broken = true; }); this.opening = null;
    }
    await this.open(); this.broken = false;
    const day = pacificDay();
    await this.days.updateOne({ _id: `${this.options.project}:${day.day}` }, { $setOnInsert: { project: this.options.project, day: day.day, epoch: randomUUID(), fence: 0, state: "blocked", leaseUntil: 0, runId: this.runId, limits: this.limits, disabled: { general: 0, search: 0 } } }, { upsert: true });
    await this.recoverDay(day.day);
    return this.status();
  }
  private async recoverDay(day: string) {
    const epoch = randomUUID(), id = `${this.options.project}:${day}`;
    const state = await this.days.findOneAndUpdate({ _id: id, $or: [{ state: { $ne: "recovering" } }, { leaseUntil: { $lt: Date.now() } }] }, { $set: { state: "recovering", epoch, leaseUntil: Date.now() + 30_000, runId: this.runId }, $inc: { fence: 1 } }, { returnDocument: "after" });
    if (!state) throw uncertain();
    // Fence old Redis tickets BEFORE taking the journal snapshot. Any earlier dispatch already has a journal record.
    await this.eval(lua.FENCE, [this.key(day)], [epoch, String(state.fence)], pacificDay().resetAt);
    const totals = await this.reservations.aggregate<{ general: number; search: number }>([
      { $match: { project: this.options.project, day, state: { $ne: "rejected" } } },
      { $group: { _id: null, general: { $sum: { $subtract: ["$units.general", "$released.general"] } }, search: { $sum: { $subtract: ["$units.search", "$released.search"] } } } },
    ]).toArray();
    const total = totals[0] ?? { general: 0, search: 0 };
    await this.eval(lua.REBUILD, [this.key(day)], [epoch, String(total.general), String(total.search), String(state.limits.general), String(state.limits.search), String(state.disabled.general), String(state.disabled.search), String(pacificDay().resetAt + 2 * 86400_000)], pacificDay().resetAt);
    const updated = await this.days.updateOne({ _id: id, epoch, state: "recovering" }, { $set: { state: "ready", leaseUntil: 0 } });
    if (updated.modifiedCount !== 1) throw uncertain();
  }
  async cacheGet(key: string): Promise<CacheEntry | null> {
    try { await this.open(); const value = await this.redis.get(`${this.prefix}:cache:${key}`); return value ? JSON.parse(value) as CacheEntry : null; }
    catch { return null; }
  }
  async cacheSet(key: string, entry: CacheEntry) {
    await this.protected(pacificDay().day, async () => { await this.redis.set(`${this.prefix}:cache:${key}`, JSON.stringify(entry), { PX: Math.max(1, entry.expires - Date.now()) }); });
  }
  async cacheDeletePrefix(prefix: string) {
    await this.open();
    for await (const keys of this.redis.scanIterator({ MATCH: `${this.prefix}:cache:${prefix}*`, COUNT: 100 })) if (keys.length) await this.redis.del(keys);
  }
  async close() { if (this.redis.isOpen) this.redis.destroy(); await this.mongo.close(); }
}
