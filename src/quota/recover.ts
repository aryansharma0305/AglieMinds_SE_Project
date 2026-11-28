import "dotenv/config";
import { loadEnv } from "../config/env.js";
import { AppError } from "../core/errors.js";
import { PersistentQuotaBackend } from "./persistentBackend.js";

const env = loadEnv();
const backend = new PersistentQuotaBackend({ project: env.YOUTUBE_PROJECT_ID ?? "", redisUrl: env.REDIS_URL, mongoUrl: env.MONGODB_URI, database: env.MONGODB_DATABASE, limits: { general: env.QUOTA_GENERAL_LIMIT, search: env.QUOTA_SEARCH_LIMIT } });
try { console.log(JSON.stringify(await backend.recover(), null, 2)); }
catch (error) { console.error(error instanceof AppError ? error.message : "Quota recovery failed. Check Redis AOF and the durable MongoDB journal; do not reset counters manually."); process.exitCode = 1; }
finally { await backend.close(); }
