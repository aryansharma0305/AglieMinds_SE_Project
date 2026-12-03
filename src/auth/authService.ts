import { AppError, ErrorCode } from "../core/errors.js";
import { logger } from "../core/logger.js";
import type { BrowserOpener } from "./browser.js";
import type { CredentialStore } from "./credentialStore.js";
import { pkceChallenge, randomToken, SCOPES, type AccessMode, type OAuthClient } from "./oauth.js";

/** FR-6.1: callback state older than five minutes fails. */
export const STATE_TTL_MS = 5 * 60_000;
/** Refresh slightly early so a token does not expire mid-request. */
const EXPIRY_SKEW_MS = 60_000;
export const GOOGLE_REVOCATION_URL = "https://myaccount.google.com/connections";

/** Starts (lazily) the local page server and returns its base URL, e.g. http://127.0.0.1:8765. */
export interface LocalWebHost { ensureStarted(): Promise<string> }

interface PendingAuthorisation {
  id: string;
  state: string;
  verifier: string;
  mode: AccessMode;
  createdAt: number;
  used: boolean;
  generation: number;
}

interface ActiveAccount {
  channelId: string | null;
  channelTitle: string | null;
  scopes: string[];
  mode: AccessMode;
  connectedAt: string;
  refreshToken: string;
  accessToken?: string;
  accessExpiresAt: number;
  saved: boolean;
}

export interface ConnectedAccount { channelId: string; channelTitle: string | null; mode: AccessMode; generation?: number }

/** What FR-5 (and other account features) need from FR-6. */
export interface AccountAccess {
  requireAccount(mode: AccessMode): Promise<ConnectedAccount>;
  /** Synchronous check immediately before a write, after token lookup/refresh. */
  assertCurrent?(account: ConnectedAccount): void;
}

export interface ConsentView {
  mode: AccessMode;
  scope: string;
  googleUrl: string;
  expiresAt: string;
  persistent: boolean;
}

export interface CallbackOutcome { ok: boolean; title: string; message: string }

const modeOf = (scopes: string[]): AccessMode | null =>
  scopes.includes(SCOPES.curate) ? "curate" : scopes.includes(SCOPES.read) ? "read" : null;

/** FR-6: Google consent with PKCE, token refresh, status and disconnect. Single local user. */
export class AuthService implements AccountAccess {
  private pending = new Map<string, PendingAuthorisation>();
  private account: ActiveAccount | null = null;
  private restored = false;
  private refreshing: Promise<string> | null = null;
  private disconnectListeners: ((channelId: string | null) => void | Promise<void>)[] = [];
  private lastWarning: string | null = null;
  private generation = 0;
  private disconnecting = false;
  private storeWork: Promise<unknown> = Promise.resolve();

  constructor(
    private oauth: OAuthClient,
    private store: CredentialStore,
    private web: LocalWebHost,
    private openBrowser: BrowserOpener,
    private now: () => number = Date.now,
  ) {}

  /** FR-6.5 / FR-5.8: proposals, approvals and operations of the account are dropped on disconnect. */
  onDisconnect(listener: (channelId: string | null) => void | Promise<void>) { this.disconnectListeners.push(listener); }

  async status() {
    await this.restore();
    const a = this.account;
    return {
      connected: Boolean(a),
      access_mode: a?.mode ?? null,
      scopes: a?.scopes ?? [],
      channel: a?.channelId ? { channel_id: a.channelId, title: a.channelTitle, url: `https://www.youtube.com/channel/${a.channelId}` } : null,
      write_ready: Boolean(a && a.mode === "curate" && a.channelId),
      login_saved: Boolean(a?.saved),
      credential_store: this.store.kind,
      sign_in_configured: this.oauth.configured,
      connected_at: a?.connectedAt ?? null,
      notes: [
        ...(a && !a.channelId ? ["This Google account has no YouTube channel. Create a channel on YouTube before creating playlists."] : []),
        ...(a && a.mode === "read" ? ["Read-only access. Connect again with access_mode 'curate' to create playlists."] : []),
        ...(!this.store.persistent ? ["No secure OS credential store is available, so login lasts only until this server stops."] : []),
        ...(this.lastWarning ? [this.lastWarning] : []),
      ],
    };
  }

  /** Starts consent: returns the local consent page (IF-02), which links on to Google. */
  async startAuthorisation(mode: AccessMode) {
    const generation = this.generation;
    if (!this.oauth.configured) throw new AppError(ErrorCode.CONFIGURATION_REQUIRED,
      "Google sign-in is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET for a Desktop OAuth client, then restart the server.");
    await this.restore();
    if (this.account?.mode === "curate" && mode === "read") throw new AppError(ErrorCode.INVALID_INPUT,
      "This account is already connected with curate access, which includes read access. Use disconnect_account first to reduce access.");
    this.pruneExpired();
    const base = await this.web.ensureStarted();
    if (this.disconnecting || generation !== this.generation) throw this.notConnected();
    const p: PendingAuthorisation = { id: randomToken(16), state: randomToken(32), verifier: randomToken(48), mode, createdAt: this.now(), used: false, generation };
    this.pending.set(p.id, p);
    const consentUrl = `${base}/consent/${p.id}`;
    const opened = await this.openBrowser(consentUrl);
    return {
      consent_url: consentUrl,
      opened_browser: opened,
      access_mode: mode,
      scope: SCOPES[mode],
      expires_at: new Date(p.createdAt + STATE_TTL_MS).toISOString(),
      next_step: opened
        ? "A browser page explains what will be shared. The user continues to Google there; then call get_account_status."
        : "Ask the user to open consent_url in their browser and continue to Google; then call get_account_status.",
    };
  }

  /** Data for the local consent page. null when the link is unknown, used or expired. */
  async consentView(id: string): Promise<ConsentView | null> {
    const p = this.pending.get(id);
    if (!p || p.used || this.now() - p.createdAt > STATE_TTL_MS) return null;
    const base = await this.web.ensureStarted();
    return {
      mode: p.mode,
      scope: SCOPES[p.mode],
      googleUrl: this.oauth.authorizeUrl({ state: p.state, challenge: pkceChallenge(p.verifier), scope: SCOPES[p.mode], redirectUri: `${base}/oauth/callback` }),
      expiresAt: new Date(p.createdAt + STATE_TTL_MS).toISOString(),
      persistent: this.store.persistent,
    };
  }

  /** FR-6.1 loopback callback. State is single-use and expires after five minutes. */
  async handleCallback(q: { state?: string | null; code?: string | null; error?: string | null }): Promise<CallbackOutcome> {
    const fail = (message: string): CallbackOutcome => { logger.warn("oauth sign-in not completed", { message }); return { ok: false, title: "Not connected", message }; };
    const p = q.state ? [...this.pending.values()].find((x) => x.state === q.state) : undefined;
    if (!p) return fail("This sign-in link is not recognised or was already used. Ask your AI client to start the connection again.");
    if (p.used) return fail("This sign-in link was already used. Ask your AI client to start the connection again.");
    p.used = true;
    this.pending.delete(p.id);
    if (this.now() - p.createdAt > STATE_TTL_MS) return fail("This sign-in link expired after five minutes. Ask your AI client to start the connection again.");
    // IF-02: denied consent leaves the account disconnected; no code is kept.
    if (q.error || !q.code) return fail("Access was not granted, so nothing was connected or stored. You can close this page.");

    const base = await this.web.ensureStarted();
    let tokens;
    try {
      tokens = await this.oauth.exchangeCode({ code: q.code, verifier: p.verifier, redirectUri: `${base}/oauth/callback` });
    } catch (err) {
      logger.warn("oauth code exchange failed", { reason: err instanceof AppError ? err.reason : "unknown" });
      return fail("Google sign-in could not be completed. Ask your AI client to start the connection again.");
    }
    const scopes = tokens.scope.split(/\s+/).filter(Boolean);
    const granted = modeOf(scopes);
    if (!granted || (p.mode === "curate" && granted !== "curate")) {
      await this.oauth.revoke(tokens.refresh_token ?? tokens.access_token);
      return fail(`The ${p.mode === "curate" ? "playlist-management" : "read-only"} YouTube permission was not granted, so nothing was connected. Try again and allow the requested access.`);
    }

    let channel;
    try {
      channel = await this.oauth.lookupChannel(tokens.access_token);
    } catch (err) {
      logger.warn("oauth channel lookup failed", err instanceof AppError
        ? { code: err.code, reason: err.reason, message: err.message }
        : { err: err instanceof Error ? err.message : String(err) });
      await this.oauth.revoke(tokens.refresh_token ?? tokens.access_token);
      return fail("Could not identify the YouTube channel for this account. Try again later.");
    }

    // NFR-SEC-02: switching to a different account requires disconnecting first.
    await this.restore();
    if (this.disconnecting || p.generation !== this.generation) {
      await this.oauth.revoke(tokens.refresh_token ?? tokens.access_token);
      return fail("This sign-in was cancelled by disconnect. Start a new connection if needed.");
    }
    if (this.account && this.account.channelId !== (channel?.id ?? null)) {
      await this.oauth.revoke(tokens.refresh_token ?? tokens.access_token);
      return fail("A different YouTube account is already connected. Disconnect it first (disconnect_account), then connect the new one.");
    }

    const refreshToken = tokens.refresh_token ?? this.account?.refreshToken;
    if (!refreshToken) {
      await this.oauth.revoke(tokens.access_token);
      return fail("Google did not return long-lived access. Remove this app from your Google account connections and try again.");
    }
    const installedGeneration = ++this.generation;
    this.account = {
      channelId: channel?.id ?? null, channelTitle: channel?.title ?? null, scopes, mode: granted,
      connectedAt: new Date(this.now()).toISOString(), refreshToken,
      accessToken: tokens.access_token, accessExpiresAt: this.now() + tokens.expires_in * 1000, saved: false,
    };
    await this.persist();
    if (this.disconnecting || installedGeneration !== this.generation) {
      await this.oauth.revoke(tokens.refresh_token ?? tokens.access_token);
      return fail("This sign-in was cancelled by disconnect. Start a new connection if needed.");
    }
    const channelNote = channel ? `YouTube channel "${channel.title}" is connected` : "Your Google account is connected, but it has no YouTube channel yet";
    return { ok: true, title: "Connected", message: `${channelNote} with ${granted === "curate" ? "playlist-management" : "read-only"} access. You can close this page and return to your AI client.` };
  }

  /** Access token for account reads. undefined when not connected. Refreshes at most once per call (FR-6.4). */
  async accessToken(): Promise<string | undefined> {
    await this.restore();
    if (this.disconnecting) return undefined;
    const a = this.account;
    if (!a) return undefined;
    if (a.accessToken && a.accessExpiresAt - EXPIRY_SKEW_MS > this.now()) return a.accessToken;
    return this.refresh();
  }

  /** Used after a 401 from YouTube: one forced refresh, then the caller retries once. */
  async refreshAfterRejection(): Promise<string> {
    await this.restore();
    if (!this.account) throw this.notConnected();
    this.account.accessToken = undefined;
    return this.refresh();
  }

  async requireAccount(mode: AccessMode): Promise<ConnectedAccount> {
    await this.restore();
    if (this.disconnecting) throw this.notConnected(mode);
    const a = this.account;
    if (!a) throw this.notConnected(mode);
    if (mode === "curate" && a.mode !== "curate") throw new AppError(ErrorCode.SCOPE_REQUIRED,
      "Creating playlists needs playlist-management access. Call start_authorisation with access_mode 'curate' and have the user approve it.");
    if (!a.channelId) throw new AppError(ErrorCode.CHANNEL_REQUIRED,
      "The connected Google account has no YouTube channel. Create a channel at https://www.youtube.com/create_channel, then try again.");
    return { channelId: a.channelId, channelTitle: a.channelTitle, mode: a.mode, generation: this.generation };
  }

  assertCurrent(expected: ConnectedAccount) {
    if (this.disconnecting || !this.account || this.account.channelId !== expected.channelId || this.account.mode !== "curate" || this.generation !== expected.generation) {
      throw new AppError(ErrorCode.AUTH_REQUIRED, "Account access changed or disconnected. Connect again and approve a new preview before writing.");
    }
  }

  /** FR-6.5: revoke when reachable, delete local credentials and account records, invalidate approvals. */
  async disconnect() {
    if (this.disconnecting) throw this.notConnected();
    this.disconnecting = true;
    this.generation++;
    this.pending.clear();
    try {
      await this.restore();
      const a = this.account;
      const deleted = await this.forget(a?.channelId ?? null);
      const pending = deleted ? {} : { local_data_note: "Some local account records could not be deleted because their storage is unreachable. Approvals are blocked now; deletion is tried again before the next account request, and the records expire within seven days." };
      if (!a) {
        return { was_connected: false, local_data_deleted: deleted, remote_revocation: "not_needed" as const,
          next_step: "No account is connected. Playlist records from an earlier sign-in expire within seven days; to delete them now, connect that account and disconnect it.", ...pending };
      }
      const revoked = await this.oauth.revoke(a.refreshToken);
      return {
        was_connected: true,
        local_data_deleted: deleted,
        ...pending,
        remote_revocation: revoked ? "revoked" as const : "failed" as const,
        ...(revoked ? {} : { revocation_url: GOOGLE_REVOCATION_URL, next_step: "Google could not be reached to revoke access. Remove the app manually at revocation_url." }),
      };
    } finally { this.disconnecting = false; }
  }

  private notConnected(mode: AccessMode = "read") {
    return new AppError(ErrorCode.AUTH_REQUIRED, `No YouTube account is connected. Call start_authorisation with access_mode '${mode}' and have the user sign in.`);
  }

  private async refresh(): Promise<string> {
    if (this.refreshing) return this.refreshing;
    const a = this.account!;
    const generation = this.generation;
    this.refreshing = (async () => {
      try {
        const t = await this.oauth.refresh(a.refreshToken);
        if (this.disconnecting || this.account !== a || this.generation !== generation) throw this.notConnected();
        a.accessToken = t.access_token;
        a.accessExpiresAt = this.now() + t.expires_in * 1000;
        if (t.refresh_token && t.refresh_token !== a.refreshToken) { a.refreshToken = t.refresh_token; await this.persist(); }
        return t.access_token;
      } catch (err) {
        if (err instanceof AppError && err.reason === "invalid_grant" && this.account === a && this.generation === generation) {
          // FR-6.4: invalid or revoked refresh credentials clear active access and require renewed consent.
          await this.forget(a.channelId);
          this.lastWarning = "The previous Google access expired or was revoked, so it was cleared. Connect again to continue.";
        }
        throw err;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  /** False when a listener could not delete its records. */
  private async forget(channelId: string | null): Promise<boolean> {
    this.generation++;
    this.account = null;
    this.refreshing = null;
    const cleanup = this.disconnectListeners.map(async (listener) => listener(channelId));
    const deleted = (await Promise.allSettled(cleanup)).every((r) => r.status === "fulfilled");
    if (!deleted) logger.warn("account record cleanup incomplete");
    await this.withStore(() => this.store.clear()).catch(() => logger.warn("credential store clear failed"));
    return deleted;
  }

  private withStore<T>(action: () => Promise<T>): Promise<T> {
    const work = this.storeWork.then(action, action);
    this.storeWork = work.then(() => undefined, () => undefined);
    return work;
  }

  private async persist() {
    const a = this.account;
    if (!a || !this.store.persistent) return;
    try {
      await this.withStore(async () => {
        if (this.account !== a || this.disconnecting) return;
        await this.store.save({ refresh_token: a.refreshToken, scopes: a.scopes, mode: a.mode, channel_id: a.channelId, channel_title: a.channelTitle, connected_at: a.connectedAt });
      });
      a.saved = true;
      this.lastWarning = null;
    } catch {
      // NFR-SEC-01: unavailable secure storage blocks saved login; the session still works.
      a.saved = false;
      this.lastWarning = "The OS credential store refused the login, so it lasts only until this server stops.";
    }
  }

  private async restore() {
    if (this.restored) return;
    this.restored = true;
    const generation = this.generation;
    try {
      const s = await this.withStore(() => this.store.load());
      const mode = s ? modeOf(s.scopes) : null;
      if (s && mode && !this.account && generation === this.generation) {
        this.account = { channelId: s.channel_id, channelTitle: s.channel_title, scopes: s.scopes, mode, connectedAt: s.connected_at, refreshToken: s.refresh_token, accessExpiresAt: 0, saved: true };
      }
    } catch {
      logger.warn("credential store load failed");
    }
  }

  private pruneExpired() {
    for (const [id, p] of this.pending) if (p.used || this.now() - p.createdAt > STATE_TTL_MS) this.pending.delete(id);
  }
}
