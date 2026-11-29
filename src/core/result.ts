import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { RequestContext } from "./context.js";
import { ErrorCode, toAppError } from "./errors.js";
import { COST_VERSION } from "../quota/backend.js";

function usage(ctx: RequestContext) {
  const q = ctx.quotaScope.usage;
  return { quota: { cost_version: COST_VERSION, consumed: q.consumed, reserved: q.reserved, released: q.released, remaining: q.remaining, accounting_unavailable: q.accounting_unavailable ?? false },
    cache: { hits: q.cache_hits, age_ms: q.oldest_cache_at === undefined ? 0 : Math.max(0, Date.now() - q.oldest_cache_at), stale: q.cache_expires_at !== undefined && Date.now() >= q.cache_expires_at } };
}

export function okResult(ctx: RequestContext, data: unknown, coverage: Record<string, unknown>): CallToolResult {
  const body = { schema_version: "1.0", request_id: ctx.requestId, status: "ok", retrieved_at: new Date().toISOString(), data, warnings: ctx.warnings, coverage, ...usage(ctx) };
  return { content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}

export function errorResult(ctx: RequestContext, err: unknown): CallToolResult {
  const e = toAppError(err);
  const retryable = e.code === ErrorCode.SERVICE_UNAVAILABLE || e.code === ErrorCode.RATE_LIMITED || e.code === ErrorCode.DEADLINE_EXCEEDED ||
    (e.code === ErrorCode.PROVIDER_FAILURE && !["quotaExceeded", "dailyLimitExceeded", "keyInvalid", "accessNotConfigured"].includes(e.reason ?? ""));
  const body = {
    schema_version: "1.0", request_id: ctx.requestId, status: "error", retrieved_at: new Date().toISOString(),
    data: null, warnings: ctx.warnings, coverage: { ...e.coverage, complete: false },
    ...usage(ctx),
    error: { code: e.code, message: e.message, retryable, ...(e.retryAfterMs === undefined ? {} : { retry_after_ms: e.retryAfterMs }), ...(e.details === undefined ? {} : { details: e.details }) },
  };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}
