/** JSON logger. Writes to stderr only: stdout carries the stdio MCP protocol stream. */
type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export class Logger {
  constructor(private level: Level = "info") {}

  setLevel(level: Level) {
    this.level = level;
  }

  private write(level: Level, msg: string, fields: Record<string, unknown> = {}) {
    if (ORDER[level] < ORDER[this.level]) return;
    process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields }) + "\n");
  }

  debug(msg: string, f?: Record<string, unknown>) { this.write("debug", msg, f); }
  info(msg: string, f?: Record<string, unknown>) { this.write("info", msg, f); }
  warn(msg: string, f?: Record<string, unknown>) { this.write("warn", msg, f); }
  error(msg: string, f?: Record<string, unknown>) { this.write("error", msg, f); }
}

export const logger = new Logger();
