import { randomUUID } from "node:crypto";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { logger, safeStack } from "../core/logger.js";

export const MCP_PATH = "/mcp";
/** Idle sessions end after 30 minutes, which is also how long quiz material lives. */
export const SESSION_IDLE_MS = 30 * 60_000;
export const MAX_SESSIONS = 100;

interface Session { server: McpServer; transport: StreamableHTTPServerTransport; lastUsed: number; active: number }

export interface HttpOptions {
  /** Called once when a session ends: client DELETE, idle expiry, eviction or shutdown. */
  onSessionEnd?: (sessionId: string) => void;
  idleMs?: number;
  maxSessions?: number;
  now?: () => number;
}

/**
 * Serves MCP over Streamable HTTP. Each client gets its own MCP session, created by `initialize` and named by the
 * random Mcp-Session-Id header, so session-owned data belongs to one client (NFR-SEC-02). Services and the
 * scoring worker are shared. There is no server-initiated stream (GET).
 */
export function startHttpServer(makeServer: (sessionId: string) => McpServer, host: string, port: number, options: HttpOptions = {}): Promise<Server> {
  const { idleMs = SESSION_IDLE_MS, maxSessions = MAX_SESSIONS, now = Date.now } = options;
  // DNS-rebinding protection: only accept requests addressed to this server's own host names.
  const allowedHosts = [`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  const sessions = new Map<string, Session>();

  const reply = (res: ServerResponse, status: number, code: number, message: string, headers: Record<string, string> = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify({ jsonrpc: "2.0", error: { code, message }, id: null }));
  };
  const end = (id: string) => {
    const s = sessions.get(id);
    if (!s) return;
    sessions.delete(id);
    try { options.onSessionEnd?.(id); } catch (err) { logger.error("session cleanup failed", { err: safeStack(err) }); }
    void s.server.close().catch(() => undefined);
  };
  const expire = () => { for (const [id, s] of sessions) if (!s.active && now() - s.lastUsed >= idleMs) end(id); };
  /** Clients often leave without DELETE. At the limit, the session unused for longest makes room. */
  const makeRoom = () => {
    expire();
    if (sessions.size < maxSessions) return true;
    const idle = [...sessions].filter(([, s]) => !s.active).sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
    if (idle) end(idle[0]);
    return sessions.size < maxSessions;
  };

  const open = async () => {
    const id = randomUUID();
    const server = makeServer(id);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: () => id, enableDnsRebindingProtection: true, allowedHosts });
    const session: Session = { server, transport, lastUsed: now(), active: 0 };
    transport.onclose = () => end(id);
    sessions.set(id, session);
    try { await server.connect(transport); }
    catch (err) { end(id); throw err; }
    return { id, session };
  };

  const http = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://placeholder").pathname;
    if (path !== MCP_PATH) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: `Not found. MCP endpoint is ${MCP_PATH}` }));
      return;
    }
    // Checked before any session lookup; the transport checks it again.
    if (!req.headers.host || !allowedHosts.includes(req.headers.host)) { reply(res, 403, -32000, "Invalid Host header."); return; }
    if (req.method !== "POST" && req.method !== "DELETE") { reply(res, 405, -32000, "Method not allowed.", { allow: "POST, DELETE" }); return; }

    try {
      const given = req.headers["mcp-session-id"];
      let id: string, session: Session;
      if (given !== undefined) {
        expire();
        const known = typeof given === "string" ? sessions.get(given) : undefined;
        // 404 tells MCP clients to initialize a new session.
        if (!known) { reply(res, 404, -32001, "Session not found or expired. Initialize a new session."); return; }
        id = given as string; session = known;
      } else {
        if (req.method === "DELETE") { reply(res, 400, -32000, "Mcp-Session-Id header is required."); return; }
        if (!makeRoom()) { reply(res, 503, -32000, "Too many active sessions. Try again shortly."); return; }
        ({ id, session } = await open());
      }
      session.active++;
      session.lastUsed = now();
      res.once("close", () => {
        session.active--;
        session.lastUsed = now();
        // Without a session header only a valid `initialize` creates a session; the transport refused anything else.
        if (given === undefined && session.transport.sessionId === undefined) end(id);
      });
      await session.transport.handleRequest(req, res);
    } catch (err) {
      logger.error("http request failed", { err: safeStack(err) });
      if (!res.headersSent) reply(res, 500, -32603, "Internal server error");
    }
  });

  const sweep = setInterval(expire, Math.min(60_000, idleMs));
  sweep.unref();
  http.once("close", () => { clearInterval(sweep); for (const id of [...sessions.keys()]) end(id); });

  return new Promise((resolveListen, reject) => {
    http.once("error", (err) => { clearInterval(sweep); reject(err); });
    http.listen(port, host, () => resolveListen(http));
  });
}
