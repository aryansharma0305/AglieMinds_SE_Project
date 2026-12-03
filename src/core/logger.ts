import { appendFileSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

/** JSON logger. Never writes to stdout: that carries the stdio MCP protocol stream. */
type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** NFR-OBS-01: one file per UTC day, seven days including today. */
export const LOG_RETENTION_DAYS = 7;
const FILE = /^server-(\d{4}-\d{2}-\d{2})\.log$/;
const DAY_MS = 24 * 3600_000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export class Logger {
  private dir: string | null = null;
  private day = "";
  private stderr = true;
  private timer: NodeJS.Timeout | null = null;

  constructor(private level: Level = "info", private now: () => number = Date.now) {}

  setLevel(level: Level) {
    this.level = level;
  }

  /**
   * Also write to daily files in `dir`. `stderr: false` (Docker) writes only there, because Docker's own logs
   * cannot expire by age. If the directory cannot be used, logging continues on stderr.
   */
  useFiles(dir: string, options: { stderr?: boolean } = {}) {
    this.dir = dir;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      this.removeExpired();
      this.stderr = options.stderr ?? true;
    } catch (err) { this.filesFailed(err); return; }
    // An idle server writes nothing, so old files are also removed on a timer.
    this.timer = setInterval(() => { try { this.removeExpired(); } catch { /* tried again next hour */ } }, 3600_000);
    this.timer.unref();
  }

  close() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.dir = null;
    this.stderr = true;
  }

  private removeExpired() {
    if (!this.dir) return;
    const oldest = dayOf(this.now() - (LOG_RETENTION_DAYS - 1) * DAY_MS);
    for (const name of readdirSync(this.dir)) {
      const day = FILE.exec(name)?.[1];
      if (!day || day >= oldest) continue;
      try { unlinkSync(join(this.dir, name)); }
      catch (err) { if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err; } // Another instance removed it first.
    }
  }

  private filesFailed(err: unknown) {
    this.close();
    this.write("warn", "log files unavailable, using stderr only", { code: (err as NodeJS.ErrnoException).code ?? "unknown" });
  }

  private write(level: Level, msg: string, fields: Record<string, unknown> = {}) {
    if (ORDER[level] < ORDER[this.level]) return;
    const now = this.now();
    const line = JSON.stringify({ ts: new Date(now).toISOString(), level, msg, ...fields }) + "\n";
    if (this.stderr) process.stderr.write(line);
    if (!this.dir) return;
    const day = dayOf(now);
    try {
      appendFileSync(join(this.dir, `server-${day}.log`), line, { mode: 0o600 });
      if (day !== this.day) { this.day = day; this.removeExpired(); }
    } catch (err) {
      if (!this.stderr) process.stderr.write(line);
      this.filesFailed(err);
    }
  }

  debug(msg: string, f?: Record<string, unknown>) { this.write("debug", msg, f); }
  info(msg: string, f?: Record<string, unknown>) { this.write("info", msg, f); }
  warn(msg: string, f?: Record<string, unknown>) { this.write("warn", msg, f); }
  error(msg: string, f?: Record<string, unknown>) { this.write("error", msg, f); }
}

export const logger = new Logger();

/** Where an unexpected error happened, without its message: messages can quote titles, quiz text or other user data. */
export function safeStack(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  return [err.name, ...(err.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 12).map((l) => l.trim())].join(" | ");
}
