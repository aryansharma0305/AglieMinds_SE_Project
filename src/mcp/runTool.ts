import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { RequestContext } from "../core/context.js";
import { ErrorCode, toAppError } from "../core/errors.js";
import { logger, safeStack } from "../core/logger.js";
import { errorResult, okResult } from "../core/result.js";

type Handler<A> = (ctx: RequestContext, args: A) => Promise<{ data: unknown; coverage: Record<string, unknown> }>;

/**
 * Runs one tool call in its own request context, builds the standard envelope and writes exactly one log line
 * (NFR-OBS-01). Only the fields below are logged: never arguments, results, prompts, quiz text, personal
 * collections or tokens (NFR-SEC-01).
 */
export function runTool<A>(tool: string, handler: Handler<A>) {
  return async (args: A): Promise<CallToolResult> => {
    const ctx = new RequestContext();
    const fields = () => {
      const given = (args as { operation_id?: unknown } | undefined)?.operation_id; // Checked by the tool's schema.
      const operation_id = ctx.operationId ?? (typeof given === "string" ? given : undefined);
      const { consumed, cache_hits } = ctx.quotaScope.usage;
      return { request_id: ctx.requestId, ...(operation_id ? { operation_id } : {}), tool, ms: Date.now() - ctx.startedAt, cache_hits, quota: { ...consumed } };
    };
    try {
      const out = await ctx.run(() => handler(ctx, args));
      logger.info("tool ok", { ...fields(), result: "ok" });
      return okResult(ctx, out.data, out.coverage);
    } catch (err) {
      const e = toAppError(err);
      logger.warn("tool error", { ...fields(), result: "error", error_code: e.code, reason: e.reason });
      if (e.code === ErrorCode.INTERNAL) logger.error("internal error", { request_id: ctx.requestId, err: safeStack(err) });
      return errorResult(ctx, e);
    }
  };
}
