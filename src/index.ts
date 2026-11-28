import "dotenv/config";
import { resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadEnv } from "./config/env.js";
import { logger } from "./core/logger.js";
import { MCP_PATH, startHttpServer } from "./mcp/http.js";
import { buildServer } from "./mcp/server.js";
import { FixtureProvider } from "./providers/fixtureProvider.js";
import type { ChannelProvider } from "./providers/types.js";
import { YouTubeApiProvider } from "./providers/youtubeApi.js";
import { YouTubeAccountProvider } from "./providers/accountProvider.js";
import { CatalogService } from "./services/catalog.js";
import { DiscoveryService } from "./services/discovery.js";
import { ChannelDiscoveryService } from "./services/channels.js";
import { RecommendationService } from "./services/recommendations.js";
import { EngagementService } from "./services/engagement.js";
import { PythonScoringClient } from "./worker/scoringClient.js";

// Resolve paths relative to the project root, not the MCP client's working directory.
const ROOT = resolve(import.meta.dirname, "..");
const abs = (p: string) => resolve(ROOT, p);

async function main() {
  const env = loadEnv();
  logger.setLevel(env.LOG_LEVEL);

  const provider: ChannelProvider =
    env.YOUTUBE_PROVIDER === "live" ? new YouTubeApiProvider(env.YOUTUBE_API_KEY!) : new FixtureProvider(abs(env.FIXTURE_PATH));

  const scorer = new PythonScoringClient(abs(env.PYTHON_BIN), abs(env.WORKER_SCRIPT), env.WORKER_TIMEOUT_MS);
  await scorer.start().catch((e) => logger.error("scoring worker failed to start", { err: String(e) }));

  const discovery = new DiscoveryService(new CatalogService(provider), scorer, env.SEARCH_PAGES_PER_CALL);
  const channels = new ChannelDiscoveryService(provider, scorer, env.SEARCH_PAGES_PER_CALL);
  const account = provider instanceof FixtureProvider ? provider : new YouTubeAccountProvider(() => env.YOUTUBE_ACCESS_TOKEN);
  const recommendations = new RecommendationService(provider, account, scorer, env.SEARCH_PAGES_PER_CALL);
  const engagement = new EngagementService(account);

  let closeTransport: () => Promise<unknown>;
  if (env.MCP_TRANSPORT === "http") {
    const http = await startHttpServer(() => buildServer(discovery, channels, recommendations, engagement), env.MCP_HTTP_HOST, env.MCP_HTTP_PORT);
    closeTransport = () => new Promise((r) => http.close(r));
    const url = `http://${env.MCP_HTTP_HOST}:${env.MCP_HTTP_PORT}${MCP_PATH}`;
    logger.info("mcp server ready", { provider: provider.name, transport: "http", url });
  } else {
    const server = buildServer(discovery, channels, recommendations, engagement);
    await server.connect(new StdioServerTransport());
    closeTransport = () => server.close();
    logger.info("mcp server ready", { provider: provider.name, transport: "stdio" });
  }

  const shutdown = async () => {
    scorer.stop();
    await closeTransport().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // A stdio server's lifetime is tied to its client; an HTTP server runs until signalled.
  if (env.MCP_TRANSPORT === "stdio") process.stdin.on("close", shutdown);
}

main().catch((e) => {
  logger.error("fatal startup error", { err: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
