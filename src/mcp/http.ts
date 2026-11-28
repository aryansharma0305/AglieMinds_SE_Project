import { createServer, type Server } from "node:http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { logger } from "../core/logger.js";

export const MCP_PATH = "/mcp";

/**
 * Serves MCP over Streamable HTTP in stateless mode: every POST to /mcp gets a fresh
 * McpServer + transport pair (cheap; the discovery service and scoring worker are shared).
 */
export function startHttpServer(makeServer: () => McpServer, host: string, port: number): Promise<Server> {
  // DNS-rebinding protection: only accept requests addressed to this server's own host names.
  const allowedHosts = [`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];

  const http = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://placeholder").pathname;
    if (path !== MCP_PATH) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: `Not found. MCP endpoint is ${MCP_PATH}` }));
      return;
    }
    if (req.method !== "POST") {
      // Stateless mode: no server-initiated SSE stream (GET) and no sessions to delete (DELETE).
      res
        .writeHead(405, { allow: "POST", "content-type": "application/json" })
        .end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null }));
      return;
    }

    const server = makeServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableDnsRebindingProtection: true,
      allowedHosts,
    });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      logger.error("http request failed", { err: err instanceof Error ? err.message : String(err) });
      if (!res.headersSent) {
        res
          .writeHead(500, { "content-type": "application/json" })
          .end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal server error" }, id: null }));
      }
    }
  });

  return new Promise((resolveListen, reject) => {
    http.once("error", reject);
    http.listen(port, host, () => resolveListen(http));
  });
}
