import { AppError, ErrorCode } from "../core/errors.js";
import { safeYouTubeReason } from "./youtubeErrors.js";
import type { PlaylistPrivacy, PlaylistWriter } from "./types.js";
import { BEFORE_DISPATCH, type GuardedRequestInit } from "./guardedFetch.js";

const BASE = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 10_000;

/** Token source from the FR-6 auth service. */
export interface WriteTokens {
  accessToken(): Promise<string | undefined>;
  refreshAfterRejection(): Promise<string>;
}

/**
 * Live playlists.insert / playlistItems.insert with owned read-back (FR-5.10, IF-10).
 * A network failure during a write is reported as "network_uncertain": the write may or may not have happened.
 */
export class YouTubePlaylistWriter implements PlaylistWriter {
  readonly name = "youtube-data-api-v3";
  constructor(private tokens: WriteTokens, private fetchImpl: typeof fetch = fetch) {}

  async insertPlaylist(p: { title: string; description: string; privacyStatus: PlaylistPrivacy }, beforeWrite?: () => void) {
    const r = await this.call<{ id?: string }>("POST", "playlists", { part: "snippet,status" },
      { snippet: { title: p.title, description: p.description }, status: { privacyStatus: p.privacyStatus } }, beforeWrite);
    if (!r.id) throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube did not confirm the new playlist.", { reason: "network_uncertain" });
    return { id: r.id };
  }

  async insertPlaylistItem(p: { playlistId: string; videoId: string; position: number }, beforeWrite?: () => void) {
    const r = await this.call<{ id?: string }>("POST", "playlistItems", { part: "snippet" },
      { snippet: { playlistId: p.playlistId, position: p.position, resourceId: { kind: "youtube#video", videoId: p.videoId } } }, beforeWrite);
    if (!r.id) throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube did not confirm the playlist item.", { reason: "network_uncertain" });
    return { id: r.id };
  }

  async getPlaylist(id: string) {
    const r = await this.call<{ items?: { id: string; snippet?: { title?: string; description?: string }; status?: { privacyStatus?: string } }[] }>(
      "GET", "playlists", { part: "snippet,status", id, maxResults: 1 });
    const item = r.items?.[0];
    return item ? { id: item.id, title: item.snippet?.title ?? "", description: item.snippet?.description ?? "", privacyStatus: item.status?.privacyStatus ?? "" } : null;
  }

  async listPlaylistItems(playlistId: string): Promise<string[]> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const r = await this.call<{ items?: { contentDetails?: { videoId?: string }; snippet?: { position?: number } }[]; nextPageToken?: string }>(
        "GET", "playlistItems", { part: "snippet,contentDetails", playlistId, maxResults: 50, pageToken });
      const items = [...(r.items ?? [])].sort((a, b) => (a.snippet?.position ?? 0) - (b.snippet?.position ?? 0));
      for (const item of items) if (item.contentDetails?.videoId) ids.push(item.contentDetails.videoId);
      pageToken = r.nextPageToken;
    } while (pageToken && ++pages < 2); // FR-5.1 caps playlists at 25 items, so two pages is plenty.
    return ids;
  }

  private async call<T>(method: "GET" | "POST", resource: string, params: Record<string, string | number | undefined>, body?: unknown, beforeWrite?: () => void): Promise<T> {
    const url = new URL(`${BASE}/${resource}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
    const token = await this.tokens.accessToken();
    if (!token) throw new AppError(ErrorCode.AUTH_REQUIRED, "No YouTube account is connected. Call start_authorisation with access_mode 'curate'.");
    {
      beforeWrite?.();
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error",
          cache: "no-store", [BEFORE_DISPATCH]: beforeWrite,
          headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
          ...(body ? { body: JSON.stringify(body) } : {}),
        } as GuardedRequestInit);
      } catch (error) {
        if (error instanceof AppError) throw error;
        throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach YouTube. The result of this step is unknown.",
          { reason: method === "POST" ? "network_uncertain" : "network" });
      }
      // Expired tokens refresh before dispatch. Rejected requests are never replayed here.
      if (res.status === 401) throw new AppError(ErrorCode.AUTH_REQUIRED, "Google access was rejected. Connect the account again with start_authorisation.");
      if (!res.ok) {
        let reason = `http_${res.status}`;
        try {
          const b = await res.json() as { error?: { errors?: { reason?: string }[] } };
          reason = safeYouTubeReason(b.error?.errors?.[0]?.reason, res.status);
        } catch { /* status is enough */ }
        if (reason === "quotaExceeded" || reason === "dailyLimitExceeded") {
          throw new AppError(ErrorCode.QUOTA_EXCEEDED, "The YouTube daily quota is used up. Try again after midnight Pacific time.", { reason });
        }
        throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube rejected this playlist step. Check the account and retry later.", { reason });
      }
      try { return await res.json() as T; }
      catch { throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube returned an unreadable response.", { reason: method === "POST" ? "network_uncertain" : "invalid_response" }); }
    }
  }
}

interface FixturePlaylist { id: string; title: string; description: string; privacyStatus: string; items: string[] }

/**
 * Offline writer for fixtures and tests. Records every write so tests can assert "zero writes".
 * `faults` simulates failures on the Nth item insert (1-based): "fail" rejects cleanly,
 * "uncertain" applies the write but loses the response.
 */
export class FixturePlaylistWriter implements PlaylistWriter {
  readonly name = "fixture";
  readonly playlists = new Map<string, FixturePlaylist>();
  writes = 0;
  faults: { itemInsert?: number; kind?: "fail" | "uncertain"; playlistInsert?: "fail" } = {};
  private itemInserts = 0;
  private seq = 0;

  async insertPlaylist(p: { title: string; description: string; privacyStatus: PlaylistPrivacy }, beforeWrite?: () => void) {
    beforeWrite?.();
    if (this.faults.playlistInsert === "fail") throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube rejected this playlist step.", { reason: "http_500" });
    this.writes++;
    const id = `PLfixturecreated${++this.seq}`;
    this.playlists.set(id, { id, title: p.title, description: p.description, privacyStatus: p.privacyStatus, items: [] });
    return { id };
  }

  async insertPlaylistItem(p: { playlistId: string; videoId: string; position: number }, beforeWrite?: () => void) {
    beforeWrite?.();
    const n = ++this.itemInserts;
    const pl = this.playlists.get(p.playlistId);
    if (!pl) throw new AppError(ErrorCode.PROVIDER_FAILURE, "Playlist not found.", { reason: "playlistNotFound" });
    if (this.faults.itemInsert === n && this.faults.kind !== "uncertain") {
      throw new AppError(ErrorCode.QUOTA_EXCEEDED, "The YouTube daily quota is used up.", { reason: "quotaExceeded" });
    }
    this.writes++;
    pl.items.splice(Math.min(p.position, pl.items.length), 0, p.videoId);
    if (this.faults.itemInsert === n) throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach YouTube.", { reason: "network_uncertain" });
    return { id: `${p.playlistId}:${p.videoId}` };
  }

  async getPlaylist(id: string) {
    const pl = this.playlists.get(id);
    return pl ? { id: pl.id, title: pl.title, description: pl.description, privacyStatus: pl.privacyStatus } : null;
  }

  async listPlaylistItems(playlistId: string) { return [...(this.playlists.get(playlistId)?.items ?? [])]; }
}
