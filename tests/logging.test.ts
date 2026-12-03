import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { Logger, logger, safeStack } from "../src/core/logger.js";
import { runTool } from "../src/mcp/runTool.js";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "yt-logs-")); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

describe("log files (NFR-OBS-01)", () => {
  it("writes one file per UTC day, keeps seven days and leaves other files alone", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const stdout = vi.spyOn(process.stdout, "write");
    let now = Date.parse("2026-12-10T23:59:00Z");
    for (const name of ["server-2026-12-03.log", "server-2026-12-04.log", "notes.txt"]) writeFileSync(join(dir, name), "old\n");
    const log = new Logger("info", () => now);
    log.useFiles(dir);
    expect(readdirSync(dir).sort()).toEqual(["notes.txt", "server-2026-12-04.log"]);
    log.info("first");
    now += 2 * 60_000;
    log.info("second");
    log.debug("below the level");
    expect(readdirSync(dir).sort()).toEqual(["notes.txt", "server-2026-12-10.log", "server-2026-12-11.log"]);
    expect(JSON.parse(readFileSync(join(dir, "server-2026-12-11.log"), "utf8"))).toMatchObject({ level: "info", msg: "second" });
    expect(stderr).toHaveBeenCalledTimes(2);
    expect(stdout).not.toHaveBeenCalled();
    log.close();
  });

  it("can write only to files, and returns to stderr when files stop working", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const log = new Logger();
    log.useFiles(join(dir, "logs"), { stderr: false });
    log.info("to file");
    expect(stderr).not.toHaveBeenCalled();
    rmSync(join(dir, "logs"), { recursive: true });
    log.info("not lost");
    expect(stderr.mock.calls.map(([line]) => JSON.parse(String(line)).msg)).toEqual(["not lost", "log files unavailable, using stderr only"]);
    expect(existsSync(join(dir, "logs"))).toBe(false);
  });
});

describe("one log line per tool call (NFR-OBS-01)", () => {
  const PRIVATE = "my private quiz text";
  const spies = () => ({ info: vi.spyOn(logger, "info").mockReturnValue(), warn: vi.spyOn(logger, "warn").mockReturnValue(), error: vi.spyOn(logger, "error").mockReturnValue() });

  it("logs a success with operation, duration, cache hits and quota, but no arguments or results", async () => {
    const log = spies();
    const r = await runTool("some_tool", async (ctx, args: { text: string }) => {
      ctx.operationId = "op_12345678";
      ctx.quotaScope.usage.cache_hits = 2;
      ctx.quotaScope.usage.consumed.general = 3;
      return { data: { echoed: args.text }, coverage: {} };
    })({ text: PRIVATE });
    expect(r.isError).not.toBe(true);
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info.mock.calls[0]).toEqual(["tool ok", {
      request_id: expect.any(String), operation_id: "op_12345678", tool: "some_tool", result: "ok", ms: expect.any(Number), cache_hits: 2, quota: { general: 3, search: 0 } }]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("logs an expected error with its code and reason, and the operation ID from the arguments", async () => {
    const log = spies();
    const r = await runTool("some_tool", async (_ctx, _args: { operation_id: string; text: string }) => {
      throw new AppError(ErrorCode.NOT_FOUND, `Not found: ${PRIVATE}`, { reason: "playlistNotFound" });
    })({ operation_id: "op_abcdefgh", text: PRIVATE });
    expect(r.isError).toBe(true);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]![1]).toMatchObject({ tool: "some_tool", result: "error", error_code: "NOT_FOUND", reason: "playlistNotFound", operation_id: "op_abcdefgh", cache_hits: 0, quota: { general: 0, search: 0 } });
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(PRIVATE);
    expect(log.error).not.toHaveBeenCalled();
  });

  it("logs where an unexpected error happened without its message", async () => {
    const log = spies();
    await runTool("some_tool", async () => { throw new TypeError(`bad value\n${PRIVATE}`); })({});
    expect(log.warn.mock.calls[0]![1]).toMatchObject({ error_code: "INTERNAL" });
    expect(log.error).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify([...log.warn.mock.calls, ...log.error.mock.calls]);
    expect(logged).toContain("TypeError");
    expect(logged).not.toContain(PRIVATE);
  });

  it("safeStack never includes a message", () => {
    expect(safeStack(new Error(PRIVATE))).not.toContain(PRIVATE);
    expect(safeStack(PRIVATE)).toBe("string");
  });
});
