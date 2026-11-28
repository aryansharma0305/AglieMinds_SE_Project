import { spawn } from "node:child_process";
import type { AccessMode } from "./oauth.js";

/** What survives a restart. Access tokens are never stored (NFR-SEC-01). */
export interface StoredAccount {
  refresh_token: string;
  scopes: string[];
  mode: AccessMode;
  channel_id: string | null;
  channel_title: string | null;
  connected_at: string;
}

export interface CredentialStore {
  readonly kind: "keychain" | "memory";
  /** false: login lasts only while this server process runs. */
  readonly persistent: boolean;
  save(account: StoredAccount): Promise<void>;
  load(): Promise<StoredAccount | null>;
  clear(): Promise<void>;
}

/** Session-only store: nothing touches disk. Used for tests, fixtures and when no OS keychain exists. */
export class MemoryCredentialStore implements CredentialStore {
  readonly kind = "memory";
  readonly persistent = false;
  private value: StoredAccount | null = null;
  async save(account: StoredAccount) { this.value = structuredClone(account); }
  async load() { return this.value ? structuredClone(this.value) : null; }
  async clear() { this.value = null; }
}

const SERVICE = ["service", "youtube-video-intelligence-mcp", "account", "default"];

function run(args: string[], input?: string): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve) => {
    let stdout = "";
    let child;
    try {
      child = spawn("secret-tool", args, { stdio: ["pipe", "pipe", "ignore"], timeout: 5000 });
    } catch {
      resolve({ code: -1, stdout: "" });
      return;
    }
    child.on("error", () => resolve({ code: -1, stdout: "" }));
    child.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(input ?? "");
  });
}

/**
 * Linux host credential store via libsecret's `secret-tool` (GNOME Keyring / KWallet).
 * The secret is passed on stdin, never as a command-line argument.
 */
export class SecretToolCredentialStore implements CredentialStore {
  readonly kind = "keychain";
  readonly persistent = true;

  static async available(): Promise<boolean> {
    if (process.platform !== "linux") return false;
    const r = await run(["--version"]);
    return r.code === 0;
  }

  async save(account: StoredAccount) {
    const r = await run(["store", "--label=YouTube Video Intelligence MCP", ...SERVICE], JSON.stringify(account));
    if (r.code !== 0) throw new Error("secret-tool store failed");
  }

  async load(): Promise<StoredAccount | null> {
    const r = await run(["lookup", ...SERVICE]);
    if (r.code !== 0 || !r.stdout.trim()) return null;
    try {
      const v = JSON.parse(r.stdout) as StoredAccount;
      return typeof v.refresh_token === "string" && Array.isArray(v.scopes) ? v : null;
    } catch {
      return null;
    }
  }

  async clear() { await run(["clear", ...SERVICE]); }
}

/** "auto": keychain when available (live mode only), otherwise session-only memory. */
export async function chooseCredentialStore(setting: "auto" | "keychain" | "memory", fixtureMode: boolean): Promise<CredentialStore> {
  if (setting === "memory" || (setting === "auto" && fixtureMode)) return new MemoryCredentialStore();
  if (await SecretToolCredentialStore.available()) return new SecretToolCredentialStore();
  return new MemoryCredentialStore();
}
