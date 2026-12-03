import { z } from "zod";

/** Empty values (e.g. `GOOGLE_CLIENT_ID=` copied from .env.example) mean "not set". */
const optionalText = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), schema.optional());

const EnvSchema = z.object({
  /** "live" calls the YouTube Data API v3; "fixture" serves offline sample data. */
  YOUTUBE_PROVIDER: z.enum(["live", "fixture"]).default("fixture"),
  YOUTUBE_API_KEY: z.string().optional(),
  YOUTUBE_ACCESS_TOKEN: z.string().trim().min(1).optional(),
  FIXTURE_PATH: z.string().default("fixtures/youtube.json"),
  PYTHON_BIN: z.string().default(process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"),
  WORKER_SCRIPT: z.string().default("worker/scorer.py"),
  WORKER_TIMEOUT_MS: z.coerce.number().int().min(500).max(60_000).default(10_000),
  /** Search pages per call; FR-1.2 caps this at 4. Each page uses one separate search call. */
  SEARCH_PAGES_PER_CALL: z.coerce.number().int().min(1).max(4).default(2),
  /** "stdio" (default): launched by an MCP client. "http": Streamable HTTP server on MCP_HTTP_HOST:MCP_HTTP_PORT at /mcp. */
  MCP_TRANSPORT: z.enum(["stdio", "http"]).default("stdio"),
  MCP_HTTP_HOST: z.string().default("127.0.0.1"),
  MCP_HTTP_PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  /** Daily log files, deleted after seven days (NFR-OBS-01). Relative to the project root. "off" disables files. */
  LOG_DIR: z.string().trim().min(1).default("logs"),
  /** false: write only to LOG_DIR. Used in Docker, whose own logs cannot expire by age. */
  LOG_STDERR: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  YOUTUBE_PROJECT_ID: optionalText(z.string().trim().regex(/^[A-Za-z0-9._:-]{1,128}$/)),
  REDIS_URL: z.string().default("redis://127.0.0.1:6389"),
  MONGODB_URI: z.string().default("mongodb://127.0.0.1:27029"),
  MONGODB_DATABASE: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default("youtube_intelligence"),
  QUOTA_GENERAL_LIMIT: z.coerce.number().int().min(1).max(10000).default(8000),
  QUOTA_SEARCH_LIMIT: z.coerce.number().int().min(1).max(100).default(80),
  /** FR-6: Google OAuth "Desktop app" client. Not needed with fixtures. */
  GOOGLE_CLIENT_ID: optionalText(z.string().trim().min(1)),
  GOOGLE_CLIENT_SECRET: optionalText(z.string().trim().min(1)),
  /** Loopback page server for consent, OAuth callback and playlist approval. 0 = any free port. */
  LOCAL_WEB_HOST: z.enum(["127.0.0.1", "::1"]).default("127.0.0.1"),
  LOCAL_WEB_PORT: z.coerce.number().int().min(0).max(65_535).default(0),
  /** auto: OS keychain (libsecret) in live mode when available, otherwise session-only memory. */
  CREDENTIAL_STORE: z.enum(["auto", "keychain", "memory"]).default("auto"),
  /** Open consent/approval pages automatically in the user's browser. */
  AUTO_OPEN_BROWSER: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  /** ISO region the playlist is for (FR-5.2 regional availability), e.g. IN or US. */
  PLAYLIST_REGION: optionalText(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) throw new Error(`Invalid configuration in: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`);
  const env = parsed.data;
  if (env.YOUTUBE_PROVIDER === "live" && !env.YOUTUBE_API_KEY) throw new Error("YOUTUBE_API_KEY is required when YOUTUBE_PROVIDER=live");
  if (env.YOUTUBE_PROVIDER === "live" && env.MCP_TRANSPORT === "http" && !["127.0.0.1", "::1"].includes(env.MCP_HTTP_HOST)) {
    throw new Error("Live account access over HTTP requires a loopback host (127.0.0.1 or ::1). Use stdio or bind locally.");
  }
  return env;
}
