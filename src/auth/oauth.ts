import { createHash, randomBytes } from "node:crypto";
import { AppError, ErrorCode } from "../core/errors.js";

/** FR-6.2: read mode is youtube.readonly; curate mode is youtube.force-ssl. No other scopes are requested. */
export const SCOPES = {
  read: "https://www.googleapis.com/auth/youtube.readonly",
  curate: "https://www.googleapis.com/auth/youtube.force-ssl",
} as const;
export type AccessMode = keyof typeof SCOPES;

/** Cryptographically random URL-safe token. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
/** PKCE S256 code challenge (RFC 7636). */
export const pkceChallenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export interface TokenSet {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  /** Space-separated granted scopes. */
  scope: string;
}

export interface ConnectedChannel { id: string; title: string }

/** Replaceable OAuth boundary (DC-04) so tests never need a live Google account. */
export interface OAuthClient {
  readonly configured: boolean;
  authorizeUrl(p: { state: string; challenge: string; scope: string; redirectUri: string }): string;
  exchangeCode(p: { code: string; verifier: string; redirectUri: string }): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<TokenSet>;
  /** true when Google confirmed revocation. */
  revoke(token: string): Promise<boolean>;
  /** FR-6.3: the channel of the authorised account, or null when it has none. */
  lookupChannel(accessToken: string): Promise<ConnectedChannel | null>;
}

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true";
const TIMEOUT_MS = 10_000;

/** Google OAuth for a Desktop client with a loopback redirect (FR-6.1). */
export class GoogleOAuthClient implements OAuthClient {
  constructor(private clientId?: string, private clientSecret?: string, private fetchImpl: typeof fetch = fetch) {}

  get configured() { return Boolean(this.clientId && this.clientSecret); }

  authorizeUrl(p: { state: string; challenge: string; scope: string; redirectUri: string }): string {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: this.clientId ?? "", redirect_uri: p.redirectUri, response_type: "code", scope: p.scope,
      state: p.state, code_challenge: p.challenge, code_challenge_method: "S256",
      // A refresh token is needed so the user does not consent on every request.
      access_type: "offline", prompt: "consent", include_granted_scopes: "false",
    }).toString();
    return url.toString();
  }

  exchangeCode(p: { code: string; verifier: string; redirectUri: string }): Promise<TokenSet> {
    return this.token({ grant_type: "authorization_code", code: p.code, code_verifier: p.verifier, redirect_uri: p.redirectUri });
  }

  refresh(refreshToken: string): Promise<TokenSet> {
    return this.token({ grant_type: "refresh_token", refresh_token: refreshToken });
  }

  async revoke(token: string): Promise<boolean> {
    try {
      const res = await this.fetchImpl(REVOKE_URL, {
        method: "POST", body: new URLSearchParams({ token }), signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "content-type": "application/x-www-form-urlencoded" },
      });
      // 400 invalid_token means it is already revoked or expired, which is the outcome we want.
      return res.ok || res.status === 400;
    } catch {
      return false;
    }
  }

  async lookupChannel(accessToken: string): Promise<ConnectedChannel | null> {
    let res: Response;
    try {
      res = await this.fetchImpl(CHANNELS_URL, { headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS), cache: "no-store" });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach YouTube to identify the connected channel. Retry the connection.", { reason: "network" });
    }
    if (!res.ok) throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube did not return the connected channel. Retry the connection.", { reason: `http_${res.status}` });
    const body = await res.json() as { items?: { id?: string; snippet?: { title?: string } }[] };
    const item = body.items?.[0];
    return item?.id ? { id: item.id, title: item.snippet?.title ?? "" } : null;
  }

  private async token(params: Record<string, string>): Promise<TokenSet> {
    if (!this.configured) throw new AppError(ErrorCode.CONFIGURATION_REQUIRED,
      "Google sign-in is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET for a Desktop OAuth client, then restart the server.");
    let res: Response;
    try {
      res = await this.fetchImpl(TOKEN_URL, {
        method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
        body: new URLSearchParams({ ...params, client_id: this.clientId!, client_secret: this.clientSecret! }),
      });
    } catch {
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach Google sign-in. Check the connection and retry.", { reason: "network" });
    }
    let body: Partial<TokenSet> & { error?: string };
    try { body = await res.json() as typeof body; } catch { body = {}; }
    if (!res.ok || !body.access_token) {
      // invalid_grant: the code/refresh token is expired, reused or revoked. Never echo Google's message.
      if (body.error === "invalid_grant") throw new AppError(ErrorCode.AUTH_REQUIRED,
        "Google access expired or was revoked. Connect the account again with start_authorisation.", { reason: "invalid_grant" });
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "Google sign-in failed. Retry the connection.", { reason: body.error ?? `http_${res.status}` });
    }
    return { access_token: body.access_token, expires_in: Number(body.expires_in ?? 3600), refresh_token: body.refresh_token, scope: body.scope ?? "" };
  }
}

/**
 * Offline stand-in for Google used with fixtures (TQ-5). It still enforces PKCE: the code carries the
 * challenge and the exchange must present the matching verifier.
 */
export class FixtureOAuthClient implements OAuthClient {
  readonly configured = true;
  revoked: string[] = [];
  private issued = 0;
  private refreshTokens = new Set<string>();
  /** Set to false to simulate a Google account with no YouTube channel. */
  channel: ConnectedChannel | null;
  /** Scopes granted on consent; defaults to exactly what was requested. */
  grantOverride?: string;

  constructor(channelId = "UCfixtureaccount", title = "Fixture Learner") {
    this.channel = { id: channelId, title };
  }

  authorizeUrl(p: { state: string; challenge: string; scope: string; redirectUri: string }): string {
    const url = new URL(p.redirectUri);
    url.searchParams.set("state", p.state);
    url.searchParams.set("code", `fixture.${p.challenge}.${Buffer.from(p.scope).toString("base64url")}`);
    return url.toString();
  }

  async exchangeCode(p: { code: string; verifier: string }): Promise<TokenSet> {
    const [prefix, challenge, scope] = p.code.split(".");
    if (prefix !== "fixture" || !challenge || !scope || pkceChallenge(p.verifier) !== challenge) {
      throw new AppError(ErrorCode.AUTH_REQUIRED, "Google rejected the sign-in code. Start the connection again.", { reason: "invalid_grant" });
    }
    const refresh = `fixture-refresh-${++this.issued}`;
    this.refreshTokens.add(refresh);
    return { access_token: `fixture-access-${this.issued}`, expires_in: 3600, refresh_token: refresh, scope: this.grantOverride ?? Buffer.from(scope, "base64url").toString() };
  }

  async refresh(refreshToken: string): Promise<TokenSet> {
    if (!this.refreshTokens.has(refreshToken)) {
      throw new AppError(ErrorCode.AUTH_REQUIRED, "Google access expired or was revoked. Connect the account again with start_authorisation.", { reason: "invalid_grant" });
    }
    return { access_token: `fixture-access-${++this.issued}`, expires_in: 3600, scope: "" };
  }

  async revoke(token: string): Promise<boolean> {
    this.revoked.push(token);
    this.refreshTokens.delete(token);
    return true;
  }

  async lookupChannel(): Promise<ConnectedChannel | null> { return this.channel; }
}
