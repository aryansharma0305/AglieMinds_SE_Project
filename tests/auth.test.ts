import { describe, expect, it, vi } from "vitest";
import { AuthService, GOOGLE_REVOCATION_URL, STATE_TTL_MS } from "../src/auth/authService.js";
import { noBrowser } from "../src/auth/browser.js";
import { MemoryCredentialStore, type CredentialStore, type StoredAccount } from "../src/auth/credentialStore.js";
import { FixtureOAuthClient, GoogleOAuthClient, pkceChallenge, SCOPES } from "../src/auth/oauth.js";
import { loadEnv } from "../src/config/env.js";

const web = { ensureStarted: async () => "http://127.0.0.1:9999" };

function setup(opts: { store?: CredentialStore; oauth?: FixtureOAuthClient } = {}) {
  let t = Date.parse("2026-11-29T10:00:00Z");
  const clock = { now: () => t, advance: (ms: number) => { t += ms; } };
  const oauth = opts.oauth ?? new FixtureOAuthClient("UCaryanlearnerxxxxxxxxxx", "Aryan Learns");
  const store = opts.store ?? new MemoryCredentialStore();
  const auth = new AuthService(oauth, store, web, noBrowser, clock.now);
  return { auth, oauth, store, clock };
}

/** Walks the consent page link to the (fixture) Google redirect, like a browser would. */
async function consent(auth: AuthService, mode: "read" | "curate") {
  const start = await auth.startAuthorisation(mode);
  const id = start.consent_url.split("/").pop()!;
  const view = await auth.consentView(id);
  const redirect = new URL(view!.googleUrl);
  return { start, id, state: redirect.searchParams.get("state")!, code: redirect.searchParams.get("code")! };
}

describe("FR-6.1 PKCE, state and loopback consent", () => {
  it("uses the S256 challenge: unpadded base64url(SHA-256(verifier))", () => {
    // Expected value computed independently with Python's hashlib/base64.
    const challenge = pkceChallenge("dBjftJeZ4CVP-mJ92K9RfMDzszfABECFEr7DsZJT5cs");
    expect(challenge).toBe("hCgSetnp0avOWgZWIMbFxg-6avAtpRB8W4PrfWzAHQk");
    expect(challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("asks Google for one YouTube scope with PKCE, state and a loopback redirect only", () => {
    const url = new URL(new GoogleOAuthClient("id.apps.googleusercontent.com", "secret").authorizeUrl({
      state: "s".repeat(43), challenge: "c".repeat(43), scope: SCOPES.curate, redirectUri: "http://127.0.0.1:9999/oauth/callback" }));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ scope: SCOPES.curate, code_challenge_method: "S256", response_type: "code", redirect_uri: "http://127.0.0.1:9999/oauth/callback", access_type: "offline" });
    expect(url.searchParams.get("scope")!.split(" ")).toHaveLength(1);
    expect(url.searchParams.has("client_secret")).toBe(false);
  });

  it("connects with curate access, reports status and never exposes tokens", async () => {
    const { auth } = setup();
    const c = await consent(auth, "curate");
    expect(c.start).toMatchObject({ access_mode: "curate", scope: SCOPES.curate, opened_browser: false });
    expect(c.start.consent_url).toMatch(/^http:\/\/127\.0\.0\.1:9999\/consent\//);
    const r = await auth.handleCallback({ state: c.state, code: c.code });
    expect(r.ok).toBe(true);
    const status = await auth.status();
    expect(status).toMatchObject({ connected: true, access_mode: "curate", write_ready: true, channel: { channel_id: "UCaryanlearnerxxxxxxxxxx" } });
    expect(JSON.stringify(status)).not.toMatch(/fixture-(access|refresh)/);
    await expect(auth.requireAccount("curate")).resolves.toMatchObject({ channelId: "UCaryanlearnerxxxxxxxxxx" });
  });

  it("rejects reused, unknown and expired state without connecting", async () => {
    const { auth, clock } = setup();
    const c = await consent(auth, "read");
    expect((await auth.handleCallback({ state: "forged-state", code: c.code })).ok).toBe(false);
    expect((await auth.handleCallback({ state: c.state, code: c.code })).ok).toBe(true);
    expect((await auth.handleCallback({ state: c.state, code: c.code })).ok).toBe(false); // single use

    const { auth: auth2, clock: clock2 } = setup();
    const late = await consent(auth2, "read");
    clock2.advance(STATE_TTL_MS + 1);
    expect(await auth2.handleCallback({ state: late.state, code: late.code })).toMatchObject({ ok: false, message: expect.stringMatching(/expired/) });
    expect((await auth2.status()).connected).toBe(false);
    expect(await auth2.consentView(late.id)).toBeNull();
    void clock;
  });

  it("rejects a code presented with the wrong PKCE verifier", async () => {
    const { auth } = setup();
    const a = await consent(auth, "read");
    const b = await consent(auth, "read");
    // b's state with a's code: the verifier stored for b does not match a's challenge.
    expect((await auth.handleCallback({ state: b.state, code: a.code })).ok).toBe(false);
    expect((await auth.status()).connected).toBe(false);
  });

  it("denied consent leaves the account disconnected and never exchanges a code (IF-02)", async () => {
    const { auth, oauth } = setup();
    const spy = vi.spyOn(oauth, "exchangeCode");
    const c = await consent(auth, "curate");
    const r = await auth.handleCallback({ state: c.state, error: "access_denied", code: "ignored" });
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/not granted/) });
    expect(spy).not.toHaveBeenCalled();
    expect((await auth.status()).connected).toBe(false);
  });
});

describe("FR-6.2 / FR-6.3 scopes and channel", () => {
  it("read mode cannot write; upgrading the same channel to curate works", async () => {
    const { auth } = setup();
    let c = await consent(auth, "read");
    await auth.handleCallback({ state: c.state, code: c.code });
    await expect(auth.requireAccount("curate")).rejects.toMatchObject({ code: "SCOPE_REQUIRED" });
    expect((await auth.status()).write_ready).toBe(false);
    c = await consent(auth, "curate");
    expect((await auth.handleCallback({ state: c.state, code: c.code })).ok).toBe(true);
    await expect(auth.requireAccount("curate")).resolves.toMatchObject({ mode: "curate" });
  });

  it("refuses a narrower grant than requested and revokes it", async () => {
    const { auth, oauth } = setup();
    oauth.grantOverride = SCOPES.read;
    const c = await consent(auth, "curate");
    expect((await auth.handleCallback({ state: c.state, code: c.code })).ok).toBe(false);
    expect(oauth.revoked).toHaveLength(1);
    expect((await auth.status()).connected).toBe(false);
  });

  it("a Google account without a channel is connected but blocked with CHANNEL_REQUIRED", async () => {
    const { auth, oauth } = setup();
    oauth.channel = null;
    const c = await consent(auth, "curate");
    expect((await auth.handleCallback({ state: c.state, code: c.code })).ok).toBe(true);
    await expect(auth.requireAccount("curate")).rejects.toMatchObject({ code: "CHANNEL_REQUIRED" });
    expect((await auth.status())).toMatchObject({ connected: true, write_ready: false });
  });

  it("switching to a different account requires disconnecting first (NFR-SEC-02)", async () => {
    const { auth, oauth } = setup();
    let c = await consent(auth, "read");
    await auth.handleCallback({ state: c.state, code: c.code });
    oauth.channel = { id: "UCsomeoneelsexxxxxxxxxxx", title: "Other" };
    c = await consent(auth, "read");
    expect(await auth.handleCallback({ state: c.state, code: c.code })).toMatchObject({ ok: false, message: expect.stringMatching(/different YouTube account/) });
    expect((await auth.status()).channel?.channel_id).toBe("UCaryanlearnerxxxxxxxxxx");
  });

  it("is honest when sign-in is not configured", async () => {
    const auth = new AuthService(new GoogleOAuthClient(), new MemoryCredentialStore(), web, noBrowser);
    await expect(auth.startAuthorisation("read")).rejects.toMatchObject({ code: "CONFIGURATION_REQUIRED" });
    expect((await auth.status()).sign_in_configured).toBe(false);
  });
});

describe("FR-6.4 refresh and FR-6.5 disconnect", () => {
  it("refreshes an expired access token once and reuses it", async () => {
    const { auth, oauth, clock } = setup();
    const c = await consent(auth, "read");
    await auth.handleCallback({ state: c.state, code: c.code });
    const first = await auth.accessToken();
    expect(await auth.accessToken()).toBe(first);
    const spy = vi.spyOn(oauth, "refresh");
    clock.advance(3600_000);
    const [a, b] = await Promise.all([auth.accessToken(), auth.accessToken()]);
    expect(a).toBe(b);
    expect(a).not.toBe(first);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("revoked refresh credentials clear access and require new consent", async () => {
    const { auth, oauth, clock } = setup();
    const onDisconnect = vi.fn();
    auth.onDisconnect(onDisconnect);
    const c = await consent(auth, "curate");
    await auth.handleCallback({ state: c.state, code: c.code });
    for (const t of [...(oauth as unknown as { refreshTokens: Set<string> }).refreshTokens]) await oauth.revoke(t);
    clock.advance(3600_000);
    await expect(auth.accessToken()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(onDisconnect).toHaveBeenCalledWith("UCaryanlearnerxxxxxxxxxx");
    expect(await auth.status()).toMatchObject({ connected: false, notes: expect.arrayContaining([expect.stringMatching(/expired or was revoked/)]) });
  });

  it("disconnect revokes, deletes local data and invalidates account records", async () => {
    const { auth, oauth, store } = setup();
    const onDisconnect = vi.fn();
    auth.onDisconnect(onDisconnect);
    const c = await consent(auth, "curate");
    await auth.handleCallback({ state: c.state, code: c.code });
    const r = await auth.disconnect();
    expect(r).toMatchObject({ was_connected: true, local_data_deleted: true, remote_revocation: "revoked" });
    expect(oauth.revoked[0]).toMatch(/^fixture-refresh-/);
    expect(await store.load()).toBeNull();
    expect(onDisconnect).toHaveBeenCalledWith("UCaryanlearnerxxxxxxxxxx");
    await expect(auth.requireAccount("read")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
  });

  it("reports a failed remote revocation separately with Google's link", async () => {
    const { auth, oauth } = setup();
    const c = await consent(auth, "read");
    await auth.handleCallback({ state: c.state, code: c.code });
    vi.spyOn(oauth, "revoke").mockResolvedValue(false);
    expect(await auth.disconnect()).toMatchObject({ local_data_deleted: true, remote_revocation: "failed", revocation_url: GOOGLE_REVOCATION_URL });
    expect((await auth.status()).connected).toBe(false);
  });
});

describe("NFR-SEC-01 credential storage", () => {
  class PersistentStore implements CredentialStore {
    readonly kind = "keychain";
    readonly persistent = true;
    saved: StoredAccount | null = null;
    fail = false;
    async save(a: StoredAccount) { if (this.fail) throw new Error("locked"); this.saved = structuredClone(a); }
    async load() { return this.saved; }
    async clear() { this.saved = null; }
  }

  it("stores only the refresh credential and restores the login after a restart", async () => {
    const store = new PersistentStore();
    const oauth = new FixtureOAuthClient("UCaryanlearnerxxxxxxxxxx", "Aryan Learns");
    const { auth } = setup({ store, oauth });
    const c = await consent(auth, "curate");
    await auth.handleCallback({ state: c.state, code: c.code });
    expect(store.saved).toMatchObject({ mode: "curate", channel_id: "UCaryanlearnerxxxxxxxxxx" });
    expect(JSON.stringify(store.saved)).not.toMatch(/fixture-access/);
    const restarted = new AuthService(oauth, store, web, noBrowser);
    expect(await restarted.status()).toMatchObject({ connected: true, login_saved: true });
    expect(await restarted.accessToken()).toMatch(/^fixture-access-/);
  });

  it("falls back to a session-only login when the secure store refuses", async () => {
    const store = new PersistentStore();
    store.fail = true;
    const { auth } = setup({ store });
    const c = await consent(auth, "read");
    expect((await auth.handleCallback({ state: c.state, code: c.code })).ok).toBe(true);
    expect(await auth.status()).toMatchObject({ connected: true, login_saved: false, notes: expect.arrayContaining([expect.stringMatching(/only until this server stops/)]) });
  });
});

describe("FR-6 configuration", () => {
  it("rejects non-loopback MCP HTTP even without a legacy access token", () => {
    expect(() => loadEnv({ YOUTUBE_PROVIDER: "live", YOUTUBE_API_KEY: "test-key", MCP_TRANSPORT: "http", MCP_HTTP_HOST: "0.0.0.0" })).toThrow(/loopback/i);
  });
  it("treats empty values copied from .env.example as unset instead of failing startup (regression)", () => {
    const env = loadEnv({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "  ", PLAYLIST_REGION: "in" });
    expect(env).toMatchObject({ GOOGLE_CLIENT_ID: undefined, GOOGLE_CLIENT_SECRET: undefined, PLAYLIST_REGION: "IN", LOCAL_WEB_HOST: "127.0.0.1", AUTO_OPEN_BROWSER: true });
    expect(() => loadEnv({ LOCAL_WEB_HOST: "0.0.0.0" })).toThrow(/LOCAL_WEB_HOST/);
  });
});

it("disconnect cancels a callback already exchanging its code and revokes its late tokens", async () => {
  const { auth, oauth, store } = setup();
  const c = await consent(auth, "curate");
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const waiting = new Promise<void>((r) => { entered = r; });
  const exchange = oauth.exchangeCode.bind(oauth);
  vi.spyOn(oauth, "exchangeCode").mockImplementation(async (p) => { const tokens = await exchange(p); entered(); await gate; return tokens; });
  const callback = auth.handleCallback({ state: c.state, code: c.code });
  await waiting;
  await auth.disconnect();
  release();
  expect((await callback).ok).toBe(false);
  expect((await auth.status()).connected).toBe(false);
  expect(await store.load()).toBeNull();
  expect(oauth.revoked).toHaveLength(1);
});

it("disconnect clears a credential save already in flight before returning", async () => {
  let saved: StoredAccount | null = null;
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const waiting = new Promise<void>((r) => { entered = r; });
  const store: CredentialStore = {
    kind: "keychain", persistent: true,
    load: async () => saved,
    save: async (value) => { entered(); await gate; saved = value; },
    clear: async () => { saved = null; },
  };
  const { auth } = setup({ store });
  const c = await consent(auth, "curate");
  const callback = auth.handleCallback({ state: c.state, code: c.code });
  await waiting;
  const disconnected = auth.disconnect();
  release();
  await disconnected;
  expect((await callback).ok).toBe(false);
  expect(saved).toBeNull();
  expect((await auth.status()).connected).toBe(false);
});

describe("GoogleOAuthClient error handling", () => {
  it("maps invalid_grant to AUTH_REQUIRED without echoing Google's message", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "secret detail" }), { status: 400 }));
    const client = new GoogleOAuthClient("id", "secret", fetchImpl as unknown as typeof fetch);
    const err = await client.refresh("r").catch((e) => e);
    expect(err).toMatchObject({ code: "AUTH_REQUIRED", reason: "invalid_grant" });
    expect(err.message).not.toContain("secret detail");
  });

  it("sends the PKCE verifier and client credentials only in the POST body", async () => {
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = new URLSearchParams(String(init!.body));
      expect(body.get("code_verifier")).toBe("v".repeat(43));
      expect(body.get("client_secret")).toBe("secret");
      return new Response(JSON.stringify({ access_token: "a", expires_in: 3599, refresh_token: "r", scope: SCOPES.read }));
    });
    const client = new GoogleOAuthClient("id", "secret", fetchImpl as unknown as typeof fetch);
    await expect(client.exchangeCode({ code: "c", verifier: "v".repeat(43), redirectUri: "http://127.0.0.1:1/oauth/callback" })).resolves.toMatchObject({ scope: SCOPES.read });
    expect(String(fetchImpl.mock.calls[0]![0])).not.toContain("secret");
  });
});
