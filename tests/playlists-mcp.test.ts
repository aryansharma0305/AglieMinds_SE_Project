import { readFileSync } from "node:fs";
import { request } from "node:http";
import { resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { AuthService } from "../src/auth/authService.js";
import { noBrowser } from "../src/auth/browser.js";
import { MemoryCredentialStore } from "../src/auth/credentialStore.js";
import { FixtureOAuthClient } from "../src/auth/oauth.js";
import { loadEnv } from "../src/config/env.js";
import { buildServer } from "../src/mcp/server.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { FixturePlaylistWriter } from "../src/providers/playlistWriter.js";
import { QuotaService } from "../src/quota/service.js";
import { MemoryQuotaBackend } from "../src/quota/backend.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { PlaylistService } from "../src/services/playlists.js";
import { LocalWebServer } from "../src/web/localServer.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";

const XSS = "<img src=x onerror=alert(1)>";
const data = JSON.parse(readFileSync("fixtures/youtube.json", "utf8"));
// NFR-SEC-03: every video title carries markup; the approval page must show it as text.
for (const v of data.videos) v.snippet.title = `${XSS} ${v.snippet.title}`;
const provider = new FixtureProvider(data);
const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
const web = new LocalWebServer("127.0.0.1", 0);
const oauth = new FixtureOAuthClient("UCaryanlearnerxxxxxxxxxx", "Aryan Learns");
const auth = new AuthService(oauth, new MemoryCredentialStore(), web, noBrowser);
const writer = new FixturePlaylistWriter();
const playlists = new PlaylistService({ publicData: provider, scorer: worker, access: auth, writer, quota: new QuotaService(new MemoryQuotaBackend()), web, openBrowser: noBrowser, searchPages: 4 });
web.attachConsent(auth);
web.attachApprovals(playlists);
auth.onDisconnect((c) => playlists.forgetAccount(c));
const server = buildServer(new DiscoveryService(new CatalogService(provider), worker, 4), undefined, undefined, undefined, { auth, playlists });
const client = new Client({ name: "fr5-fr6-test", version: "1" });

const body = (r: unknown) => JSON.parse(((r as CallToolResult).content[0] as { text: string }).text);
const call = async (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
const unescape = (s: string) => s.replace(/&amp;/g, "&");

/** Raw HTTP so the Host header can be forged (fetch does not allow it). */
function rawGet(url: string, host: string): Promise<number> {
  return new Promise((ok, fail) => {
    const u = new URL(url);
    request({ hostname: u.hostname, port: u.port, path: u.pathname, headers: { host } }, (res) => { res.resume(); ok(res.statusCode!); }).on("error", fail).end();
  });
}

beforeAll(async () => {
  await worker.start();
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
}, 20000);
afterAll(async () => { await client.close(); await server.close(); worker.stop(); await web.close(); });

describe("FR-5 and FR-6 through MCP and the local pages", () => {
  let base = "";
  let proposalId = "";
  let approvalUrl = "";
  let operationId = "";

  it("lists the account and playlist tools with strict schemas and honest side-effect labels (FR-7.1)", async () => {
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["get_account_status", "start_authorisation", "disconnect_account", "propose_playlist",
      "request_playlist_confirmation", "create_playlist", "propose_playlist_resume", "resume_playlist", "get_operation_status"]));
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    expect(byName.propose_playlist!.annotations?.readOnlyHint).toBe(true);
    expect(byName.create_playlist!.annotations?.readOnlyHint).toBe(false);
    expect(byName.disconnect_account!.annotations?.destructiveHint).toBe(true);
    for (const t of tools) expect(t.inputSchema.additionalProperties).toBe(false);
  });

  it("works while disconnected and refuses account features until consent", async () => {
    expect(body(await call("get_account_status")).data).toMatchObject({ connected: false, write_ready: false });
    const r = await call("propose_playlist", { topic: "python", total_duration_seconds: 3600, max_video_duration_seconds: 1200, language: "en" });
    expect(body(r).error.code).toBe("AUTH_REQUIRED");
  });

  it("rejects missing language, invalid bounds and M>T through MCP before any provider lookup (FR-5.1, AT-06)", async () => {
    const search = vi.spyOn(provider, "searchVideos");
    const reads = vi.spyOn(provider, "videosList");
    const valid = { topic: "python", total_duration_seconds: 7200, max_video_duration_seconds: 1200, language: "en" };
    try {
      const { language: _language, ...missingLanguage } = valid;
      for (const args of [missingLanguage, { ...valid, total_duration_seconds: 0 }, { ...valid, total_duration_seconds: 86401 },
        { ...valid, max_video_duration_seconds: 0 }, { ...valid, max_video_duration_seconds: 86401 },
        { ...valid, min_total_duration_seconds: 7201 }, { ...valid, max_items: 0 }, { ...valid, max_items: 26 },
        { ...valid, max_items: 1.5 }, { ...valid, approved: true }]) {
        const result = await call("propose_playlist", args);
        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toMatch(/Input validation error/);
      }
      expect(search).not.toHaveBeenCalled();
      expect(reads).not.toHaveBeenCalled();
      expect(writer.writes).toBe(0);
    } finally { search.mockRestore(); reads.mockRestore(); }
  });

  it("connects through the consent page and the loopback callback", async () => {
    const start = body(await call("start_authorisation", { access_mode: "curate" })).data;
    base = new URL(start.consent_url).origin;
    expect(base).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const page = await fetch(start.consent_url);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'none'");
    const html = await page.text();
    expect(html).toContain("youtube.force-ssl");
    expect(html).toMatch(/disconnect/i);
    const google = unescape(/href="([^"]+)" class|class="button primary" href="([^"]+)"/.exec(html)!.slice(1).find(Boolean)!);
    const cb = await fetch(google);
    expect(cb.status).toBe(200);
    expect(await cb.text()).toContain("Connected");
    expect((await fetch(google)).status).toBe(400); // state is single use
    expect(body(await call("get_account_status")).data).toMatchObject({ connected: true, access_mode: "curate", write_ready: true });
  });

  it("rejects requests addressed to another host name (DNS rebinding)", async () => {
    expect(await rawGet(`${base}/oauth/callback`, "evil.example.com")).toBe(421);
  });

  it("proposes, then refuses to create without the user's approval", async () => {
    const r = body(await call("propose_playlist", { topic: "python programming", total_duration_seconds: 3600, max_video_duration_seconds: 1200, language: "en" }));
    expect(r.status).toBe("ok");
    proposalId = r.data.proposal.proposal_id;
    expect(r.data.proposal.items.length).toBeGreaterThan(0);
    const denied = body(await call("create_playlist", { proposal_id: proposalId, revision: 1, idempotency_key: "first-create" }));
    expect(denied.error.code).toBe("APPROVAL_REQUIRED");
    // A model-supplied confirmation flag is not a thing: unknown fields are rejected.
    expect((await call("create_playlist", { proposal_id: proposalId, revision: 1, idempotency_key: "first-create", approved: true })).isError).toBe(true);
    expect(writer.writes).toBe(0);
  });

  it("the approval page escapes metadata, needs a same-origin POST with CSRF, and decides once", async () => {
    const r = body(await call("request_playlist_confirmation", { proposal_id: proposalId, revision: 1 }));
    approvalUrl = r.data.approval_page_url;
    expect(r.data.next_step).toMatch(/Do not open or submit/);
    const page = await fetch(approvalUrl);
    const html = await page.text();
    expect(html).not.toContain(XSS);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toMatch(/Privacy<\/th><td><strong>private/);
    // Under "no-referrer" a real browser sends `Origin: null` on this form's POST, so approval could never succeed.
    expect(page.headers.get("referrer-policy")).toBe("same-origin");
    const cookie = page.headers.get("set-cookie")!.split(";")[0]!;
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)![1]!;
    const post = (headers: Record<string, string>, form = `csrf=${csrf}&action=approve`) =>
      fetch(approvalUrl, { method: "POST", body: form, headers: { "content-type": "application/x-www-form-urlencoded", ...headers } });

    expect((await post({ cookie })).status).toBe(403); // no Origin
    expect((await post({ cookie, origin: "null" })).status).toBe(403); // opaque origin
    expect((await post({ cookie, origin: "http://evil.example.com" })).status).toBe(403);
    expect((await post({ origin: base })).status).toBe(403); // no cookie
    expect((await post({ cookie, origin: base }, "csrf=wrong&action=approve")).status).toBe(403);
    expect(body(await call("create_playlist", { proposal_id: proposalId, revision: 1, idempotency_key: "first-create" })).error.code).toBe("APPROVAL_REQUIRED");

    const ok = await post({ cookie, origin: base });
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("Approved");
    expect((await post({ cookie, origin: base })).status).toBe(409);
    expect(writer.writes).toBe(0);
  });

  it("creates the approved playlist once and reports its status", async () => {
    const args = { proposal_id: proposalId, revision: 1, idempotency_key: "second-create" };
    const r = body(await call("create_playlist", args));
    expect(r.data.operation).toMatchObject({ state: "completed", verified: true, privacy: "private" });
    expect(r.data.operation.playlist_url).toMatch(/^https:\/\/www\.youtube\.com\/playlist\?list=/);
    operationId = r.data.operation.operation_id;
    const writes = writer.writes;
    expect(body(await call("create_playlist", args)).data.operation.operation_id).toBe(operationId);
    expect(writer.writes).toBe(writes);
    expect(writer.playlists.size).toBe(1);
    expect(body(await call("get_operation_status", { operation_id: operationId })).data.operation.state).toBe("completed");
  });

  it("disconnect revokes access and makes account records inaccessible (FR-6.5, FR-7.3)", async () => {
    const r = body(await call("disconnect_account"));
    expect(r.data).toMatchObject({ was_connected: true, remote_revocation: "revoked", local_data_deleted: true });
    expect(oauth.revoked.length).toBe(1);
    expect(body(await call("get_account_status")).data.connected).toBe(false);
    expect(body(await call("get_operation_status", { operation_id: operationId })).error.code).toBe("AUTH_REQUIRED");
    expect((await fetch(approvalUrl)).status).toBe(404);
  });
});
