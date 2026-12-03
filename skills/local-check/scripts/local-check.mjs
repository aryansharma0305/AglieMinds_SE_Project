#!/usr/bin/env node
/**
 * local-check (SK-09, SK-10): build, test, start the server, call get_video over MCP, stop it, report.
 * Usage: node skills/local-check/scripts/local-check.mjs [--live --video <id or URL>]
 * Exit 0 = all passed, 1 = something failed, 2 = nothing failed but something was blocked.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv, stripVTControlCharacters } from "node:util";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const { values: opts } = parseArgs({ options: { live: { type: "boolean", default: false }, video: { type: "string" } } });
const mode = opts.live ? "live" : "fixture";
const FIXTURE_VIDEO = "vid001AAAAA";
const win = process.platform === "win32";

// Like the server: real environment first, then .env. Values are only tested for presence, never printed.
const dotenv = existsSync(join(root, ".env")) ? parseEnv(readFileSync(join(root, ".env"), "utf8")) : {};
const setting = (name) => (process.env[name] ?? dotenv[name] ?? "").trim();

// Set explicitly so that a developer's .env (which may say "live") cannot change what is checked.
const safeEnv = { ...process.env, YOUTUBE_PROVIDER: "fixture", CREDENTIAL_STORE: "memory", AUTO_OPEN_BROWSER: "false", LOCAL_WEB_PORT: "0", LOG_LEVEL: "warn" };

const steps = [];
const record = (step, status, evidence) => { steps.push({ step, status, evidence }); console.log(`[${status}] ${step}: ${evidence}`); return status === "PASS"; };
const text = (e) => (e instanceof Error ? e.message : String(e)).split("\n")[0].slice(0, 300);

function command(step, script) {
  const started = Date.now();
  const r = spawnSync("npm", ["run", "--silent", script], { cwd: root, env: safeEnv, encoding: "utf8", shell: win, timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  const out = stripVTControlCharacters(`${r.stdout ?? ""}${r.stderr ?? ""}`).trim();
  const counts = out.split("\n").map((l) => l.trim()).filter((l) => /^(Tests\s+\d|Ran \d+ tests)/.test(l)).join("; ").replace(/\s+/g, " ");
  const evidence = `npm run ${script}, exit ${r.status ?? `none (${r.error?.code ?? r.signal})`}, ${((Date.now() - started) / 1000).toFixed(1)} s${counts ? `, ${counts}` : ""}`;
  if (r.status === 0) return record(step, "PASS", evidence);
  console.log(out.split("\n").slice(-40).join("\n"));
  return record(step, "FAIL", evidence);
}

function prerequisites() {
  const missing = [];
  if (Number(process.versions.node.split(".")[0]) < 22) missing.push(`Node 22 or newer (this is ${process.versions.node})`);
  if (!existsSync(join(root, "node_modules/@modelcontextprotocol/sdk"))) missing.push("node_modules (run npm install)");
  const python = resolve(root, setting("PYTHON_BIN") || (win ? ".venv/Scripts/python.exe" : ".venv/bin/python"));
  if (spawnSync(python, ["-c", "import sklearn, numpy"], { stdio: "ignore" }).status !== 0) missing.push("Python worker packages in .venv (see README, Running Locally)");
  if (missing.length) return record("prerequisites", "BLOCKED", `missing: ${missing.join("; ")}`);
  return record("prerequisites", "PASS", `Node ${process.versions.node}, node_modules and Python worker packages found`);
}

/** Live settings only matter to the server steps; the build and tests always run offline. */
function liveReady() {
  if (!opts.live) return true;
  const missing = ["YOUTUBE_API_KEY", "YOUTUBE_PROJECT_ID"].filter((n) => !setting(n));
  if (!opts.video) missing.push("--video <id or URL>");
  if (missing.length) return record("live settings", "BLOCKED", `missing: ${missing.join(", ")}`);
  return record("live settings", "PASS", "required settings are present (values not shown)");
}

const freePort = () => new Promise((ok, fail) => {
  const s = createServer().once("error", fail);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); });
});

async function server() {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/mcp`;
  const child = spawn(process.execPath, ["dist/index.js"], {
    cwd: root, stdio: ["ignore", "ignore", "pipe"],
    env: { ...safeEnv, YOUTUBE_PROVIDER: mode, MCP_TRANSPORT: "http", MCP_HTTP_HOST: "127.0.0.1", MCP_HTTP_PORT: String(port) },
  });
  let log = "";
  child.stderr.on("data", (d) => { log = (log + d).slice(-4000); });
  const exited = new Promise((ok) => { child.once("exit", ok); child.once("error", ok); });
  const running = () => child.exitCode === null && child.signalCode === null && child.pid !== undefined;
  const killOnExit = () => child.kill("SIGKILL");
  process.once("exit", killOnExit);
  for (const s of ["SIGINT", "SIGTERM"]) process.once(s, () => process.exit(1));

  let client;
  try {
    const deadline = Date.now() + 30_000;
    let lastError = "no reply";
    while (!client && running() && Date.now() < deadline) {
      const c = new Client({ name: "local-check", version: "1.0.0" });
      try { await c.connect(new StreamableHTTPClientTransport(new URL(url))); client = c; }
      catch (e) { lastError = text(e); await c.close().catch(() => undefined); await new Promise((r) => setTimeout(r, 250)); }
    }
    const tools = client ? (await client.listTools()).tools.map((t) => t.name) : [];
    const started = client && running() && tools.includes("get_video");
    if (!started) {
      if (log) console.log(log.trim());
      record("start server", "FAIL", !running() ? "the server process exited during start-up" : client ? "get_video is not listed" : `no MCP connection at ${url} (${lastError})`);
      record("get_video", "BLOCKED", "the server did not start");
    } else {
      record("start server", "PASS", `${url}, ${mode} mode, ${tools.length} tools listed`);
      const video_ref = opts.live ? opts.video : FIXTURE_VIDEO;
      const reply = await client.callTool({ name: "get_video", arguments: { video_ref } });
      const body = JSON.parse(reply.content[0].text);
      const id = body.data?.video?.id;
      const right = typeof id === "string" && (opts.live ? video_ref.includes(id) : id === FIXTURE_VIDEO);
      if (!reply.isError && body.status === "ok" && right) record("get_video", "PASS", `status ok, video ${id}, request ${body.request_id}`);
      else record("get_video", "FAIL", body.error ? `${body.error.code}: ${body.error.message}` : `unexpected reply: status ${body.status}, video ${id}`);
    }
  } catch (e) {
    record(steps.some((s) => s.step === "start server") ? "get_video" : "start server", "FAIL", text(e));
  } finally {
    await client?.close().catch(() => undefined);
    const wasRunning = running();
    if (wasRunning) child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timer);
    process.removeListener("exit", killOnExit);
    record("stop server", child.signalCode === "SIGKILL" ? "FAIL" : "PASS",
      !wasRunning ? "the process had already exited" : child.signalCode === "SIGKILL" ? "it ignored SIGTERM and was killed" : `process ${child.pid} exited`);
  }
}

const git = (...args) => spawnSync("git", args, { cwd: root, encoding: "utf8" }).stdout?.trim() ?? "";
const commit = `${git("rev-parse", "--short", "HEAD") || "unknown commit"}${git("status", "--porcelain") ? " with uncommitted changes" : ""}`;
console.log(`local-check: ${mode} mode, ${commit}, ${process.platform}, ${new Date().toISOString()}`);

const block = (names, why) => names.forEach((n) => record(n, "BLOCKED", why));
if (!prerequisites()) block(["build", "typescript tests", "python tests", "start server", "get_video", "stop server"], "prerequisites are missing");
else {
  const built = command("build", "build");
  command("typescript tests", "test");
  command("python tests", "test:py");
  if (!built) block(["start server", "get_video", "stop server"], "the build failed, so dist/ may be old");
  else if (!liveReady()) block(["start server", "get_video", "stop server"], "live settings are missing");
  else await server();
}

const count = (s) => steps.filter((x) => x.status === s).length;
console.log(`\n| Step | Result | Evidence |\n| --- | --- | --- |\n${steps.map((s) => `| ${s.step} | ${s.status} | ${s.evidence.replaceAll("|", "/")} |`).join("\n")}`);
const result = count("FAIL") ? "FAIL" : count("BLOCKED") ? "BLOCKED" : "PASS";
console.log(`\nRESULT: ${result} (${count("PASS")} passed, ${count("FAIL")} failed, ${count("BLOCKED")} blocked)`);
process.exit(result === "PASS" ? 0 : result === "FAIL" ? 1 : 2);
