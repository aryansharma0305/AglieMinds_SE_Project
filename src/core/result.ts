import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { RequestContext } from "./context.js";
import { toAppError } from "./errors.js";

export function okResult(ctx: RequestContext, data: unknown, coverage: Record<string, unknown>): CallToolResult {
  const body = { request_id: ctx.requestId, status: "ok", retrieved_at: new Date().toISOString(), data, warnings: ctx.warnings, coverage };
  return { content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}

export function errorResult(ctx: RequestContext, err: unknown): CallToolResult {
  const e = toAppError(err);
  const body = { request_id: ctx.requestId, status: "error", error: { code: e.code, message: e.message } };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(body, null, 2) }] };
}
