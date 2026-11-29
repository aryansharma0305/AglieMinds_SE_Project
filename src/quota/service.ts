import { createHmac, randomUUID, createHash } from "node:crypto";
import { AppError, ErrorCode } from "../core/errors.js";
import { BEFORE_DISPATCH, type GuardedRequestInit } from "../providers/guardedFetch.js";
import { validYouTubeResponse } from "../providers/responseValidation.js";
import { safeYouTubeReason } from "../providers/youtubeErrors.js";
import { COST_VERSION, requestCost, sleep, type QuotaBackend, type Ticket } from "./backend.js";
import { checkDeadline, makeQuotaScope, quotaScopes, runQuotaScope, type QuotaScope } from "./scope.js";
import type { QuotaGate, QuotaUnits } from "./quotaGate.js";

const add = (to: QuotaUnits, amount: QuotaUnits, sign = 1) => { to.general += sign * amount.general; to.search += sign * amount.search; };
export class QuotaService implements QuotaGate {
  private tickets = new WeakMap<QuotaScope, Ticket[]>();
  private dispatches = new WeakMap<QuotaScope, Promise<unknown>>();
  private secret = randomUUID();
  private accountEpoch = randomUUID();
  constructor(private backend: QuotaBackend, private options: { sleep?: (ms: number) => Promise<void>; random?: () => number } = {}) {}
  status() { return this.backend.status(); }
  close() { return this.backend.close(); }
  invalidateAccountCache() {
    const prefix = `account:${this.accountEpoch}:`; this.accountEpoch = randomUUID();
    return this.backend.cacheDeletePrefix(prefix);
  }
  private bind(scope: QuotaScope) {
    let tickets = this.tickets.get(scope);
    if (!tickets) {
      tickets = []; this.tickets.set(scope, tickets);
      scope.finalizers.add(async () => {
        await this.dispatches.get(scope)?.catch(() => undefined);
        for (const ticket of tickets!) add(scope.usage.released, await this.backend.release(ticket));
        const status = await this.backend.status(); scope.usage.remaining = status.remaining;
        if (!status.ready) scope.usage.accounting_unavailable = true;
      });
    }
    return tickets;
  }
  async reserve(units: QuotaUnits) {
    const scope = quotaScopes.getStore();
    if (!scope) throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, "Quota reservation requires an active request context.");
    await this.reserveTicket(scope, units);
  }
  private async reserveTicket(scope: QuotaScope, units: QuotaUnits) {
    checkDeadline(scope);
    const tickets = this.bind(scope);
    const ticket = await this.backend.reserve(units, scope.id);
    tickets.push(ticket); add(scope.usage.reserved, units);
    return ticket;
  }
  private serial<T>(scope: QuotaScope, action: () => Promise<T>): Promise<T> {
    const work = (this.dispatches.get(scope) ?? Promise.resolve()).then(action, action);
    this.dispatches.set(scope, work.then(() => undefined, () => undefined));
    return work;
  }
  wrapFetch(upstream: typeof fetch = fetch): typeof fetch {
    return async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      // OAuth exchange/revocation are not YouTube Data API calls. Their fixed endpoints stay in the auth adapter.
      if (url.origin !== "https://www.googleapis.com" || !url.pathname.startsWith("/youtube/v3/")) return upstream(input, init);
      const action = () => this.call(upstream, url, init as GuardedRequestInit | undefined);
      return quotaScopes.getStore() ? action() : runQuotaScope(makeQuotaScope(), action);
    };
  }
  private async call(upstream: typeof fetch, url: URL, init?: GuardedRequestInit): Promise<Response> {
    const scope = quotaScopes.getStore()!; checkDeadline(scope); this.bind(scope);
    const method = (init?.method ?? "GET").toUpperCase();
    const resource = url.pathname.split("/").at(-1)!;
    const cost = requestCost(method, resource);
    const headers = new Headers(init?.headers);
    const token = headers.get("authorization");
    const canonical = new URL(url); canonical.searchParams.delete("key"); canonical.searchParams.sort();
    const privateScope = token ? `account:${this.accountEpoch}:${createHmac("sha256", this.secret).update(token).digest("hex")}` : "public";
    const key = `${privateScope}:${createHash("sha256").update(canonical.href).digest("hex")}`;
    const cacheable = method === "GET" && init?.cache !== "no-store" && !scope.fresh;
    if (cacheable) {
      const cached = await this.backend.cacheGet(key);
      if (cached && cached.expires > Date.now()) {
        let valid = false;
        try { valid = validYouTubeResponse(JSON.parse(cached.body), resource); } catch { /* never serve corrupt cache data */ }
        if (valid) {
          scope.usage.cache_hits++;
          scope.usage.oldest_cache_at = Math.min(scope.usage.oldest_cache_at ?? cached.at, cached.at);
          scope.usage.cache_expires_at = Math.min(scope.usage.cache_expires_at ?? cached.expires, cached.expires);
          return new Response(cached.body, { headers: { "content-type": "application/json" } });
        }
      }
    }
    for (let attempt = 0; attempt < (method === "GET" ? 3 : 1); attempt++) {
      if (init?.signal?.aborted) throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "The provider read timed out. Retry with fewer items.");
      checkDeadline(scope); init?.[BEFORE_DISPATCH]?.();
      let response: Response;
      let started = false;
      try {
        const sent = await this.serial(scope, async () => {
          checkDeadline(scope);
          const ticket = this.bind(scope).find((t) => t.remaining.general >= cost.general && t.remaining.search >= cost.search) ?? await this.reserveTicket(scope, cost);
          const receipt = await this.backend.dispatch(ticket, cost, resource, scope.id, scope.deadline);
          add(scope.usage.consumed, cost);
          // No await between this last guard and invoking upstream: token/account changes cannot slip past accounting waits.
          try { checkDeadline(scope); init?.[BEFORE_DISPATCH]?.(); }
          catch (error) { await this.backend.refund(ticket, cost, receipt); add(scope.usage.consumed, cost, -1); throw error; }
          const deadline = AbortSignal.timeout(Math.max(1, scope.deadline - Date.now()));
          started = true;
          return { pending: upstream(url, { ...init, redirect: "error", signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline }) };
        });
        response = await sent.pending;
      } catch (error) {
        if (started && method === "POST") throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube did not confirm this write. Its result is unknown; verify before retrying.", { reason: "network_uncertain" });
        if (error instanceof AppError) throw error;
        if (Date.now() >= scope.deadline) throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "YouTube did not complete within this request's time limit. Retry with fewer items.");
        if (method !== "GET" || attempt === 2) throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach YouTube. Check connectivity and retry.", { reason: method === "POST" ? "network_uncertain" : "network" });
        await this.retryDelay(scope, attempt, 0); continue;
      }
      let reason: string | undefined;
      if (!response.ok) {
        try { const body = await response.clone().json() as { error?: { errors?: { reason?: string }[] } }; reason = safeYouTubeReason(body.error?.errors?.[0]?.reason, response.status); } catch { /* status remains authoritative */ }
        if (["quotaExceeded", "dailyLimitExceeded"].includes(reason ?? "")) {
          await this.backend.disable(resource === "search" ? "search" : "general");
          const status = await this.backend.status();
          throw new AppError(ErrorCode.QUOTA_EXCEEDED, `YouTube reported exhausted quota. This local bucket is disabled until ${status.reset_at ?? "Pacific midnight"}; check Cloud project usage.`, { reason });
        }
        if (reason === "youtubeSignupRequired") throw new AppError(ErrorCode.CHANNEL_REQUIRED, "This Google account needs a YouTube channel. Create one and reconnect; this request was not retried.", { reason });
        const retryable = response.status === 429 || [500, 502, 503, 504].includes(response.status) || ["rateLimitExceeded", "userRateLimitExceeded", "backendError"].includes(reason ?? "");
        if (method === "GET" && retryable && attempt < 2) {
          const value = response.headers.get("retry-after");
          const after = value ? /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Math.max(0, Date.parse(value) - Date.now()) : 0;
          await this.retryDelay(scope, attempt, Number.isFinite(after) ? after : 0); continue;
        }
        if (response.status === 429 || ["rateLimitExceeded", "userRateLimitExceeded"].includes(reason ?? "")) throw new AppError(ErrorCode.RATE_LIMITED, "YouTube is rate limiting this project. Wait before retrying.", { reason, retryAfterMs: 1000 });
        return response;
      }
      if (cacheable) {
        const body = await response.clone().text();
        let valid = false;
        try { valid = body.length <= 5_000_000 && validYouTubeResponse(JSON.parse(body), resource); } catch { /* malformed responses are request-local failures */ }
        if (!valid) throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube returned invalid metadata. Retry later.", { reason: "invalid_response" });
        const at = Date.now();
        await this.backend.cacheSet(key, { body, at, expires: at + (token ? 15 * 60_000 : 24 * 3600_000) });
      }
      return response;
    }
    throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube retries were exhausted.");
  }
  private async retryDelay(scope: QuotaScope, attempt: number, retryAfter: number) {
    const delay = Math.max(retryAfter, 250 * 2 ** attempt + Math.floor((this.options.random ?? Math.random)() * 250));
    if (Date.now() + delay >= scope.deadline) throw new AppError(ErrorCode.RATE_LIMITED, "The retry delay exceeds this request's remaining time. Wait and retry separately.", { retryAfterMs: delay });
    await (this.options.sleep ?? sleep)(delay);
  }
}
export { COST_VERSION };
