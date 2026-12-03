import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { CallbackOutcome, ConsentView, LocalWebHost } from "../auth/authService.js";
import { SCOPES } from "../auth/oauth.js";
import { logger, safeStack } from "../core/logger.js";
import { quotaScopes } from "../quota/scope.js";
import type { ApprovalPageView } from "../services/playlists.js";

export interface ConsentHandler {
  consentView(id: string): Promise<ConsentView | null>;
  handleCallback(q: { state?: string | null; code?: string | null; error?: string | null }): Promise<CallbackOutcome>;
}
export interface ApprovalHandler {
  approvalPage(token: string): Promise<ApprovalPageView>;
  decide(token: string, csrf: string, action: "approve" | "cancel"): Promise<{ ok: boolean; message: string }>;
}

const MAX_BODY = 8 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

/** IF-04 / NFR-SEC-03: every untrusted value is escaped before it reaches HTML. */
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" })[c]!);
const fmt = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}h ${m}m ${sec}s` : `${m}m ${sec}s`;
};

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:16px/1.5 system-ui,sans-serif;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d1d1f;background:#fff}
h1{font-size:1.5rem}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.4rem;border-bottom:1px solid #ddd;vertical-align:top}
.actions{display:flex;gap:1rem;margin:1.5rem 0}button,a.button{font:inherit;padding:.6rem 1.2rem;border-radius:.4rem;border:2px solid #1d1d1f;background:#fff;color:#1d1d1f;cursor:pointer;text-decoration:none}
button.primary,a.primary{background:#0b57d0;border-color:#0b57d0;color:#fff}
:focus-visible{outline:3px solid #f4b400;outline-offset:2px}.note{background:#f3f6fb;padding:.8rem;border-radius:.4rem}.warn{background:#fff4e5}
@media (prefers-color-scheme:dark){body{background:#121212;color:#eee}button,a.button{background:#222;color:#eee;border-color:#eee}.note{background:#1e2633}.warn{background:#3a2a10}th,td{border-color:#444}}
</style></head><body><main>${body}</main></body></html>`;
}

/**
 * One loopback-only HTTP server for the consent page, the OAuth callback (FR-6.1) and the playlist
 * approval page (FR-5.7, IF-03). It starts lazily the first time a page is needed.
 */
export class LocalWebServer implements LocalWebHost {
  private server: Server | null = null;
  private starting: Promise<string> | null = null;
  private base = "";
  private consent?: ConsentHandler;
  private approvals?: ApprovalHandler;

  constructor(private host = "127.0.0.1", private port = 0) {}

  attachConsent(h: ConsentHandler) { this.consent = h; }
  attachApprovals(h: ApprovalHandler) { this.approvals = h; }

  ensureStarted(): Promise<string> {
    if (this.starting) return this.starting;
    this.starting = new Promise<string>((resolve, reject) => {
      // The server is started lazily from inside a tool call, and request handlers would otherwise inherit that
      // call's (soon closed) quota scope via AsyncLocalStorage, failing every later YouTube read with
      // DEADLINE_EXCEEDED. Each page request gets its own scope from the quota layer instead.
      const server = createServer((req, res) => { quotaScopes.exit(() => { void this.route(req, res); }); });
      server.once("error", (e) => { this.starting = null; reject(e); });
      server.listen(this.port, this.host, () => {
        const { port } = server.address() as AddressInfo;
        this.server = server;
        const hostPart = this.host.includes(":") ? `[${this.host}]` : this.host;
        this.base = `http://${hostPart}:${port}`;
        logger.info("local pages ready", { url: this.base });
        resolve(this.base);
      });
    });
    return this.starting;
  }

  async close() {
    const s = this.server;
    this.server = null;
    this.starting = null;
    if (s) await new Promise<void>((r) => { s.close(() => r()); s.closeAllConnections?.(); });
  }

  private send(res: ServerResponse, status: number, html: string, extra: Record<string, string> = {}) {
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      "x-frame-options": "DENY", "x-content-type-options": "nosniff", // "same-origin", not "no-referrer": under no-referrer browsers send `Origin: null` on our own form posts,
      // which the approval Origin check must reject. Cross-site links (YouTube, Google) still get no referrer.
      "referrer-policy": "same-origin", "cache-control": "no-store",
      ...extra,
    }).end(html);
  }

  private async route(req: IncomingMessage, res: ServerResponse) {
    try {
      // DNS-rebinding protection: only our own loopback origin is served.
      const origin = new URL(this.base);
      if (req.headers.host !== origin.host) { this.send(res, 421, page("Wrong address", "<h1>Wrong address</h1>")); return; }
      const url = new URL(req.url ?? "/", this.base);
      const parts = url.pathname.split("/").filter(Boolean);

      if (req.method === "GET" && parts[0] === "consent" && parts.length === 2 && TOKEN.test(parts[1]!)) return await this.consentPage(res, parts[1]!);
      if (req.method === "GET" && url.pathname === "/oauth/callback") return await this.callback(res, url);
      if (parts[0] === "approve" && parts.length === 2 && TOKEN.test(parts[1]!)) {
        if (req.method === "GET") return await this.approvalPage(res, parts[1]!);
        if (req.method === "POST") return await this.approvalDecision(req, res, parts[1]!);
        this.send(res, 405, page("Not allowed", "<h1>Not allowed</h1>"), { allow: "GET, POST" });
        return;
      }
      this.send(res, 404, page("Not found", "<h1>Page not found</h1><p>This link is not valid. Return to your AI client.</p>"));
    } catch (err) {
      logger.error("local page failed", { err: safeStack(err) });
      if (!res.headersSent) this.send(res, 500, page("Error", "<h1>Something went wrong</h1><p>Return to your AI client and try again.</p>"));
    }
  }

  // ------------------------------------------------------------- consent (IF-02)

  private async consentPage(res: ServerResponse, id: string) {
    const v = await this.consent?.consentView(id);
    if (!v) { this.send(res, 410, page("Link expired", "<h1>This link expired or was already used</h1><p>Ask your AI client to start the connection again.</p>")); return; }
    const curate = v.scope === SCOPES.curate;
    this.send(res, 200, page("Connect YouTube", `
<h1>Connect your YouTube account</h1>
<p>The YouTube Video Intelligence MCP server is asking for <strong>${curate ? "permission to manage your YouTube playlists" : "read-only access to your YouTube account"}</strong>.</p>
<div class="note${curate ? " warn" : ""}"><p><strong>Permission requested:</strong> <code>${esc(v.scope)}</code></p>
${curate ? "<p>This Google permission is broad: it allows managing your YouTube account. This server only uses it to create a <em>new</em> playlist and add videos to it, and only after you approve that exact playlist on a separate page. It never uploads, deletes, likes, subscribes or edits other playlists.</p>"
    : "<p>This lets the server read your likes, subscriptions and playlists to make recommendations and summaries. It cannot change anything.</p>"}</div>
<h2>How your data is used</h2>
<ul><li>Account metadata is sent to your AI client, which has its own data policy.</li>
<li>Google tokens are ${v.persistent ? "kept in your operating system's credential store" : "kept only in memory and forgotten when the server stops"}; they are never written to logs or shown to the AI.</li>
<li>You can disconnect at any time (ask your AI client to disconnect). That deletes local data and revokes access with Google. You can also remove access at <a href="https://myaccount.google.com/connections">myaccount.google.com/connections</a>.</li></ul>
<p>This link expires at ${esc(new Date(v.expiresAt).toLocaleTimeString())}.</p>
<div class="actions"><a class="button primary" href="${esc(v.googleUrl)}">Continue to Google</a><a class="button" href="/oauth/callback?error=access_denied">Cancel</a></div>`));
  }

  private async callback(res: ServerResponse, url: URL) {
    const q = url.searchParams;
    // A bare cancel link from our own consent page has no state; treat it as a denial without touching auth.
    const outcome = q.get("state")
      ? await this.consent!.handleCallback({ state: q.get("state"), code: q.get("code"), error: q.get("error") })
      : { ok: false, title: "Not connected", message: "Access was not granted, so nothing was connected or stored. You can close this page." };
    this.send(res, outcome.ok ? 200 : 400, page(outcome.title, `<h1>${esc(outcome.title)}</h1><p role="status">${esc(outcome.message)}</p>`));
  }

  // ------------------------------------------------------------- approval (IF-03)

  private async approvalPage(res: ServerResponse, token: string) {
    const v = await this.approvals?.approvalPage(token);
    if (!v || v.state === "unknown") { this.send(res, 404, page("Not found", "<h1>Approval request not found</h1><p>Ask your AI client for a new preview.</p>")); return; }
    const p = v.proposal!;
    const done: Record<string, string> = {
      approved: "You already approved this playlist. Return to your AI client.",
      cancelled: "You cancelled this playlist. Nothing will be created.",
      used: "This approval was already used.",
      invalidated: "This approval is no longer valid. Ask your AI client for a new preview.",
      expired: "This preview expired. Ask your AI client for a new preview.",
    };
    const rows = p.items.map((i) => `<tr><td>${i.position + 1}</td><td><a href="${esc(i.url)}">${esc(i.title || i.video_id)}</a><br><small>${esc(i.channel_title ?? "Unknown channel")}</small></td><td>${fmt(i.duration_seconds)}</td></tr>`).join("");
    const c = p.constraints;
    const csrfCookie: Record<string, string> = v.csrf ? { "set-cookie": `approval_csrf=${v.csrf}; HttpOnly; SameSite=Strict; Path=/approve/${token}` } : {};
    this.send(res, 200, page("Approve playlist", `
<h1>${p.kind === "resume" ? "Approve adding the missing videos" : "Approve this new playlist?"}</h1>
<p>Account: <strong>${esc(v.channel_title ?? v.channel_id)}</strong> (${esc(v.channel_id)}) &middot; Proposal ${esc(p.proposal_id)}, revision ${p.revision}</p>
<table><tbody>
<tr><th scope="row">Title</th><td>${esc(p.title)}</td></tr>
<tr><th scope="row">Description</th><td>${esc(p.description) || "<em>none</em>"}</td></tr>
<tr><th scope="row">Privacy</th><td><strong>${esc(p.privacy)}</strong>${p.privacy !== "private" ? " &mdash; others can find or open this playlist" : ""}</td></tr>
<tr><th scope="row">Total</th><td>${fmt(p.total_duration_seconds)} for ${p.item_count} videos (limit ${fmt(c.total_duration_seconds)}${c.min_total_duration_seconds ? `, minimum ${fmt(c.min_total_duration_seconds)}` : ""})</td></tr>
<tr><th scope="row">Limits</th><td>Each video at most ${fmt(c.max_video_duration_seconds)}; language "${esc(c.language)}"; topic "${esc(c.topic)}"</td></tr>
<tr><th scope="row">Shortfall</th><td>${fmt(Math.max(0, v.shortfall_seconds ?? 0))} below the total limit</td></tr>
</tbody></table>
${c.topic_path ? `<h2>Suggested topic path</h2><p>From <strong>${esc(c.topic_path.topic_a)}</strong> to <strong>${esc(c.topic_path.topic_b)}</strong>. This order and its explanations are suggestions based on metadata, not verified prerequisites, lesson coverage or teaching quality.</p>
<p>Full approved order: ${c.topic_path.video_ids.map(esc).join(" &rarr; ")}. ${p.kind === "resume" ? "Only the missing approved videos are listed below." : "Every step will be saved in this exact order."}</p>
<ul>${(p.topic_path_links ?? []).map(link => `<li>${esc(link.from)} &rarr; ${esc(link.to)}: score ${esc(String(link.score))}; matched terms: ${link.terms.map(esc).join(", ")}</li>`).join("")}</ul>` : ""}
<h2>Videos in order</h2>
<table><thead><tr><th scope="col">#</th><th scope="col">Video</th><th scope="col">Length</th></tr></thead><tbody>${rows}</tbody></table>
${v.csrf ? `<p>Expires at ${esc(new Date(p.expires_at).toLocaleTimeString())}. Opening or closing this page does not approve anything.</p>
<form method="post" class="actions"><input type="hidden" name="csrf" value="${esc(v.csrf)}">
<button type="submit" name="action" value="approve" class="primary">Approve and allow creation</button>
<button type="submit" name="action" value="cancel">Cancel</button></form>`
      : `<p class="note" role="status">${esc(done[v.state] ?? "This request is closed.")}</p>`}`), csrfCookie);
  }

  private async approvalDecision(req: IncomingMessage, res: ServerResponse, token: string) {
    const origin = new URL(this.base).origin;
    // Forged cross-site posts carry another Origin (or none from a page); only our own page may post.
    if (req.headers.origin !== origin) { this.send(res, 403, page("Not allowed", "<h1>Not allowed</h1><p>Approve only from the approval page itself.</p>")); return; }
    if (!String(req.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) { this.send(res, 415, page("Not allowed", "<h1>Not allowed</h1>")); return; }
    const body = await readBody(req);
    if (body === null) { this.send(res, 413, page("Too large", "<h1>Request too large</h1>")); return; }
    const form = new URLSearchParams(body);
    const cookie = /(?:^|;\s*)approval_csrf=([A-Za-z0-9_-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? "";
    const csrf = form.get("csrf") ?? "";
    const action = form.get("action");
    if (!csrf || csrf !== cookie || (action !== "approve" && action !== "cancel")) {
      this.send(res, 403, page("Not allowed", "<h1>Not allowed</h1><p>This form is not valid. Reload the approval page and try again.</p>")); return;
    }
    const r = await this.approvals!.decide(token, csrf, action);
    this.send(res, r.ok ? 200 : 409, page(r.ok ? (action === "approve" ? "Approved" : "Cancelled") : "Not recorded",
      `<h1>${r.ok ? (action === "approve" ? "Approved" : "Cancelled") : "Not recorded"}</h1><p role="status">${esc(r.message)}</p>`),
    { "set-cookie": `approval_csrf=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/approve/${token}` });
  }
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) { resolve(null); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}
