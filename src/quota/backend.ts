import { randomUUID } from "node:crypto";
import { AppError, ErrorCode } from "../core/errors.js";
import type { QuotaUnits } from "./quotaGate.js";

export const COST_VERSION = "youtube-granular-2026-11-v1";
export const DEFAULT_LIMITS: QuotaUnits = { general: 8000, search: 80 };
export interface Ticket { id: string; day: string; epoch: string; remaining: QuotaUnits }
export interface CacheEntry { body: string; at: number; expires: number }
export interface QuotaStatus {
  ready: boolean; mode: "fixture" | "persistent"; cost_version: string; remaining: QuotaUnits | null;
  limits?: QuotaUnits; reset_at?: string; recovery_required?: boolean; message?: string;
  disabled?: QuotaUnits;
}
export interface QuotaBackend {
  reserve(units: QuotaUnits, requestId: string): Promise<Ticket>;
  dispatch(ticket: Ticket, cost: QuotaUnits, resource: string, requestId: string, deadline: number): Promise<string>;
  refund(ticket: Ticket, cost: QuotaUnits, attemptId: string): Promise<void>;
  release(ticket: Ticket): Promise<QuotaUnits>;
  disable(bucket: keyof QuotaUnits): Promise<void>;
  status(): Promise<QuotaStatus>;
  cacheGet(key: string): Promise<CacheEntry | null>;
  cacheSet(key: string, entry: CacheEntry): Promise<void>;
  cacheDeletePrefix(prefix: string): Promise<void>;
  close(): Promise<void>;
}
export function assertUnits(units: QuotaUnits) {
  if (![units.general, units.search].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new AppError(ErrorCode.INVALID_INPUT, "Quota units must be non-negative whole numbers.");
}
export function requestCost(method: string, resource: string): QuotaUnits {
  if (method === "GET" && resource === "search") return { general: 0, search: 1 };
  if (method === "GET" && ["videos", "channels", "subscriptions", "playlists", "playlistItems", "videoCategories"].includes(resource)) return { general: 1, search: 0 };
  if (method === "POST" && ["playlists", "playlistItems"].includes(resource)) return { general: 50, search: 0 };
  throw new AppError(ErrorCode.INVALID_INPUT, "This YouTube operation is not supported.");
}
const dayFormatter = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" });
const dayAt = (at: number) => dayFormatter.format(at);
/** First instant of the next Pacific date, including 23/25-hour DST days. */
export function pacificDay(at = Date.now()): { day: string; resetAt: number } {
  const day = dayAt(at);
  let low = at, high = at + 27 * 3600_000;
  while (high - low > 1) { const middle = Math.floor((low + high) / 2); if (dayAt(middle) === day) low = middle; else high = middle; }
  return { day, resetAt: high };
}
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const quotaError = (resetAt: number) => new AppError(ErrorCode.QUOTA_EXCEEDED,
  `The local YouTube quota bucket is exhausted or disabled. It resets at ${new Date(resetAt).toISOString()} (Pacific midnight). Other project clients may also spend quota.`, { retryAfterMs: Math.max(0, resetAt - Date.now()) });

/** Explicit fixture/test backend; never used as fallback for live infrastructure. */
export class MemoryQuotaBackend implements QuotaBackend {
  readonly cache = new Map<string, CacheEntry>();
  private used: QuotaUnits = { general: 0, search: 0 };
  private day = pacificDay();
  private disabled = new Set<keyof QuotaUnits>();
  private dispatches: number[] = [];
  constructor(private limits: QuotaUnits = DEFAULT_LIMITS) {}
  private reset() { const current = pacificDay(); if (current.day !== this.day.day) { this.day = current; this.used = { general: 0, search: 0 }; this.disabled.clear(); } }
  async reserve(units: QuotaUnits): Promise<Ticket> {
    assertUnits(units); this.reset();
    if ((["general", "search"] as const).some((k) => units[k] > 0 && (this.disabled.has(k) || this.used[k] + units[k] > this.limits[k]))) throw quotaError(this.day.resetAt);
    this.used.general += units.general; this.used.search += units.search;
    return { id: randomUUID(), day: this.day.day, epoch: "fixture", remaining: { ...units } };
  }
  async dispatch(ticket: Ticket, cost: QuotaUnits, _resource: string, _requestId: string, deadline: number) {
    this.reset();
    if (ticket.day !== this.day.day) throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "Quota day changed. Retry this request.");
    while (true) {
      const now = Date.now(); this.dispatches = this.dispatches.filter((t) => t > now - 1000);
      if (now >= deadline) throw new AppError(ErrorCode.RATE_LIMITED, "Project rate limit reached within this request's deadline.", { retryAfterMs: 1000 });
      if (this.dispatches.length < 5) { this.dispatches.push(now); break; }
      await sleep(Math.min(this.dispatches[0]! + 1001 - now, deadline - now));
    }
    if ((["general", "search"] as const).some((k) => cost[k] > ticket.remaining[k] || cost[k] > 0 && this.disabled.has(k))) throw quotaError(this.day.resetAt);
    ticket.remaining.general -= cost.general; ticket.remaining.search -= cost.search;
    return randomUUID();
  }
  async refund(ticket: Ticket, cost: QuotaUnits) { ticket.remaining.general += cost.general; ticket.remaining.search += cost.search; }
  async release(ticket: Ticket) {
    const units = { ...ticket.remaining }; this.reset();
    if (ticket.day === this.day.day) { this.used.general -= units.general; this.used.search -= units.search; }
    ticket.remaining = { general: 0, search: 0 }; return units;
  }
  async disable(bucket: keyof QuotaUnits) { this.disabled.add(bucket); }
  async status(): Promise<QuotaStatus> { this.reset(); return { ready: true, mode: "fixture", cost_version: COST_VERSION, limits: this.limits, disabled: { general: Number(this.disabled.has("general")), search: Number(this.disabled.has("search")) }, remaining: { general: this.limits.general - this.used.general, search: this.limits.search - this.used.search }, reset_at: new Date(this.day.resetAt).toISOString() }; }
  async cacheGet(key: string) { const entry = this.cache.get(key); if (entry && entry.expires > Date.now()) return entry; this.cache.delete(key); return null; }
  async cacheSet(key: string, entry: CacheEntry) { this.cache.set(key, entry); }
  async cacheDeletePrefix(prefix: string) { for (const key of this.cache.keys()) if (key.startsWith(prefix)) this.cache.delete(key); }
  async close() {}
}
