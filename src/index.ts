import "dotenv/config";
import { resolve } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadEnv } from "./config/env.js";
import { logger } from "./core/logger.js";
import { MCP_PATH, startHttpServer } from "./mcp/http.js";
import { buildServer } from "./mcp/server.js";
import { FixtureProvider } from "./providers/fixtureProvider.js";
import type { ChannelProvider, ComparisonProvider } from "./providers/types.js";
import { YouTubeApiProvider } from "./providers/youtubeApi.js";
import { YouTubeAccountProvider } from "./providers/accountProvider.js";
import { TopicPathService } from "./services/topicPath.js";
import { ComparisonService } from "./services/comparison.js";
import { CatalogService } from "./services/catalog.js";
import { DiscoveryService } from "./services/discovery.js";
import { ChannelDiscoveryService } from "./services/channels.js";
import { RecommendationService } from "./services/recommendations.js";
import { EngagementService } from "./services/engagement.js";
import { PythonScoringClient } from "./worker/scoringClient.js";
import { AuthService } from "./auth/authService.js";
import { noBrowser, openInBrowser } from "./auth/browser.js";
import { chooseCredentialStore } from "./auth/credentialStore.js";
import { FixtureOAuthClient, GoogleOAuthClient } from "./auth/oauth.js";
import { FixturePlaylistWriter, YouTubePlaylistWriter } from "./providers/playlistWriter.js";
import { QuotaService } from "./quota/service.js";
import { MemoryQuotaBackend } from "./quota/backend.js";
import { PersistentQuotaBackend } from "./quota/persistentBackend.js";
import { PlaylistService } from "./services/playlists.js";
import { MemoryPlaylistStore } from "./services/playlistStore.js";
import { MongoPlaylistStore } from "./services/mongoPlaylistStore.js";
import { LocalWebServer } from "./web/localServer.js";
import { QuizService } from "./services/quiz.js";
import { randomUUID } from "node:crypto";

// Resolve paths relative to the project root, not the MCP client's working directory.
const ROOT = resolve(import.meta.dirname, "..");
const abs = (p: string) => resolve(ROOT, p);

async function main() {
  const env = loadEnv();
  logger.setLevel(env.LOG_LEVEL);
  if (env.LOG_DIR !== "off") logger.useFiles(abs(env.LOG_DIR), { stderr: env.LOG_STDERR });
  const quota = new QuotaService(env.YOUTUBE_PROVIDER === "fixture" ? new MemoryQuotaBackend() : new PersistentQuotaBackend({
    project: env.YOUTUBE_PROJECT_ID ?? "", redisUrl: env.REDIS_URL, mongoUrl: env.MONGODB_URI, database: env.MONGODB_DATABASE,
    limits: { general: env.QUOTA_GENERAL_LIMIT, search: env.QUOTA_SEARCH_LIMIT },
  }));
  const managedFetch = quota.wrapFetch();

  const provider: ChannelProvider & ComparisonProvider =
    env.YOUTUBE_PROVIDER === "live" ? new YouTubeApiProvider(env.YOUTUBE_API_KEY!, managedFetch) : new FixtureProvider(abs(env.FIXTURE_PATH));

  const scorer = new PythonScoringClient(abs(env.PYTHON_BIN), abs(env.WORKER_SCRIPT), env.WORKER_TIMEOUT_MS);
  await scorer.start().catch((e) => logger.error("scoring worker failed to start", { err: String(e) }));

  const discovery = new DiscoveryService(new CatalogService(provider), scorer, env.SEARCH_PAGES_PER_CALL);
  const channels = new ChannelDiscoveryService(provider, scorer, env.SEARCH_PAGES_PER_CALL);
  // FR-6: consent, tokens and the local pages. Fixtures use an offline stand-in for Google.
  const fixtureMode = provider instanceof FixtureProvider;
  const web = new LocalWebServer(env.LOCAL_WEB_HOST, env.LOCAL_WEB_PORT);
  const oauth = fixtureMode ? new FixtureOAuthClient(await provider.currentChannelId()) : new GoogleOAuthClient(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, managedFetch);
  const store = await chooseCredentialStore(env.CREDENTIAL_STORE, fixtureMode);
  const opener = env.AUTO_OPEN_BROWSER ? openInBrowser : noBrowser;
  const auth = new AuthService(oauth, store, web, opener);
  web.attachConsent(auth);

  // YOUTUBE_ACCESS_TOKEN stays as a developer fallback for FR-3/FR-4 until everyone uses login.
  const account = fixtureMode ? provider : new YouTubeAccountProvider(async () => (await auth.accessToken()) ?? env.YOUTUBE_ACCESS_TOKEN, managedFetch);
  const recommendations = new RecommendationService(provider, account, scorer, env.SEARCH_PAGES_PER_CALL);
  const engagement = new EngagementService(account, Date.now, auth);

  // FR-5/8: whole-operation reservations feed the same transport that charges each actual attempt.
  // NFR-REL-01/02: live playlist records are durable; fixtures stay offline.
  const playlistStore = fixtureMode ? new MemoryPlaylistStore() : new MongoPlaylistStore({ mongoUrl: env.MONGODB_URI, database: env.MONGODB_DATABASE });
  const playlists = new PlaylistService({
    store: playlistStore,
    publicData: provider, scorer, access: auth, quota, web, openBrowser: opener,
    writer: fixtureMode ? new FixturePlaylistWriter() : new YouTubePlaylistWriter(auth, managedFetch),
    searchPages: env.SEARCH_PAGES_PER_CALL, region: env.PLAYLIST_REGION,
  });
  web.attachApprovals(playlists);
  auth.onDisconnect((channelId) => playlists.forgetAccount(channelId));
  auth.onDisconnect(() => quota.invalidateAccountCache());
  auth.onDisconnect(() => engagement.forgetAccount());
  const comparison = new ComparisonService(provider, scorer);
  const topicPaths = new TopicPathService(provider, scorer, env.SEARCH_PAGES_PER_CALL, env.PLAYLIST_REGION);
  // FR-11: quizzes from user-supplied text. Owned by the connected channel, else by this server's MCP session.
  const quiz = new QuizService(provider, { currentChannelId: async () => (await auth.status()).channel?.channel_id ?? null });
  auth.onDisconnect((channelId) => quiz.forgetChannel(channelId));
  const features = { auth, playlists, quota, comparison, topicPaths, quiz };

  let closeTransport: () => Promise<unknown>;
  if (env.MCP_TRANSPORT === "http") {
    const http = await startHttpServer((session) => buildServer(discovery, channels, recommendations, engagement, { ...features, quizSession: session }),
      env.MCP_HTTP_HOST, env.MCP_HTTP_PORT, { onSessionEnd: (session) => quiz.forgetSession(session) });
    closeTransport = () => new Promise((r) => http.close(r));
    const url = `http://${env.MCP_HTTP_HOST}:${env.MCP_HTTP_PORT}${MCP_PATH}`;
    logger.info("mcp server ready", { provider: provider.name, transport: "http", url });
  } else {
    const server = buildServer(discovery, channels, recommendations, engagement, { ...features, quizSession: randomUUID() });
    await server.connect(new StdioServerTransport());
    closeTransport = () => server.close();
    logger.info("mcp server ready", { provider: provider.name, transport: "stdio" });
  }

  const shutdown = async () => {
    scorer.stop();
    await web.close().catch(() => undefined);
    await closeTransport().catch(() => undefined);
    await quota.close().catch(() => undefined);
    await playlistStore.close().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // A stdio server's lifetime is tied to its client; an HTTP server runs until signalled.
  if (env.MCP_TRANSPORT === "stdio") process.stdin.on("close", shutdown);
}

main().catch((e) => {
  logger.close(); // Always show this on stderr, also when Docker logs only to files.
  logger.error("fatal startup error", { err: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
