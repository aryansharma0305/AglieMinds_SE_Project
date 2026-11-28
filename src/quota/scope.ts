import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { AppError, ErrorCode } from "../core/errors.js";
import type { QuotaUnits } from "./quotaGate.js";

export interface QuotaScope {
  id: string;
  deadline: number;
  closed: boolean;
  fresh?: boolean;
  finalizers: Set<() => Promise<void>>;
  usage: { consumed: QuotaUnits; reserved: QuotaUnits; released: QuotaUnits; remaining: QuotaUnits | null; cache_hits: number; oldest_cache_at?: number; cache_expires_at?: number; accounting_unavailable?: boolean };
}
export const quotaScopes = new AsyncLocalStorage<QuotaScope>();
export const makeQuotaScope = (id = randomUUID(), timeout = 30_000): QuotaScope => ({
  id, deadline: Date.now() + timeout, closed: false, finalizers: new Set(),
  usage: { consumed: { general: 0, search: 0 }, reserved: { general: 0, search: 0 }, released: { general: 0, search: 0 }, remaining: null, cache_hits: 0 },
});
export async function runQuotaScope<T>(scope: QuotaScope, action: () => Promise<T>): Promise<T> {
  return quotaScopes.run(scope, async () => {
    try { return await action(); }
    finally {
      scope.closed = true;
      for (const finish of scope.finalizers) {
        try { await finish(); } catch { scope.usage.accounting_unavailable = true; scope.usage.remaining = null; }
      }
    }
  });
}
export function checkDeadline(scope: QuotaScope) {
  if (scope.closed || Date.now() >= scope.deadline) throw new AppError(ErrorCode.DEADLINE_EXCEEDED, "This request reached its time limit. Retry with fewer items or pages.");
}
/** Nested async context rather than a mutable flag: concurrent reads cannot accidentally share freshness policy. */
export function freshReads<T>(action: () => Promise<T>): Promise<T> {
  const scope = quotaScopes.getStore();
  return scope ? quotaScopes.run({ ...scope, fresh: true }, action) : action();
}
