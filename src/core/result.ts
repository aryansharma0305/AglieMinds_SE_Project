import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { RequestContext } from "./context.js";
import { ErrorCode, toAppError } from "./errors.js";

export function okResult(ctx: RequestContext, data: unknown, coverage: Record<string, unknown>): CallToolResult {
  const body = { schema_version: "1.0", request_id: ctx.requestId, status: "ok", retrieved_at: new Date().toISOString(), data, warnings: ctx.warnings, coverage };
  return { content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}

export function errorResult(ctx: RequestContext, err: unknown): CallToolResult {
  const e = toAppError(err);
  const retryable = e.code === ErrorCode.SERVICE_UNAVAILABLE ||
    (e.code === ErrorCode.PROVIDER_FAILURE && !["quotaExceeded", "dailyLimitExceeded", "keyInvalid", "accessNotConfigured"].includes(e.reason ?? ""));
  const body = {
    schema_version: "1.0", request_id: ctx.requestId, status: "error", retrieved_at: new Date().toISOString(),
    data: null, warnings: ctx.warnings, coverage: { complete: false },
    error: { code: e.code, message: e.message, retryable },
  };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}
