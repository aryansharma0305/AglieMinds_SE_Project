import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { RequestContext } from "../core/context.js";
import { ErrorCode, toAppError } from "../core/errors.js";
import { logger } from "../core/logger.js";
import { errorResult, okResult } from "../core/result.js";
import type { DiscoveryService } from "../services/discovery.js";

export const SERVER_NAME = "youtube-video-intelligence";
export const SERVER_VERSION = "0.1.0";

export const FindSimilarVideosInput = z.object({
  video_ref: z.string().trim().min(1).max(2048).describe("Seed video ID or youtube.com / youtu.be URL"),
  limit: z.number().int().min(1).max(25).default(10).describe("Number of results (1-25, default 10)"),
  language: z
    .string()
    .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "Use a language tag such as 'en' or 'en-US'.")
    .transform((s) => s.split("-")[0]!.toLowerCase())
    .optional()
    .describe("Only return videos whose declared language matches (e.g. 'en')"),
});
type FindSimilarVideosArgs = z.infer<typeof FindSimilarVideosInput>;

export function buildServer(discovery: DiscoveryService): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { capabilities: { tools: {} } });

  server.registerTool(
    "find_similar_videos",
    {
      title: "Find similar videos",
      description: "Rank YouTube videos with similar metadata (title, tags, description) to a seed video using TF-IDF cosine similarity.",
      inputSchema: FindSimilarVideosInput,
      annotations: { readOnlyHint: true },
    },
    async (args: FindSimilarVideosArgs): Promise<CallToolResult> => {
      const ctx = new RequestContext();
      try {
        const out = await discovery.findSimilarVideos(ctx, args);
        logger.info("tool ok", { request_id: ctx.requestId, tool: "find_similar_videos", ms: Date.now() - ctx.startedAt });
        return okResult(ctx, out.data, out.coverage);
      } catch (err) {
        const e = toAppError(err);
        logger.warn("tool error", { request_id: ctx.requestId, tool: "find_similar_videos", error_code: e.code, reason: e.reason });
        if (e.code === ErrorCode.INTERNAL) logger.error("internal error", { request_id: ctx.requestId, err: err instanceof Error ? err.stack : String(err) });
        return errorResult(ctx, e);
      }
    },
  );

  return server;
}
