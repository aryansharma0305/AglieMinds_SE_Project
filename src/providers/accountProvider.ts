import { AppError, ErrorCode } from "../core/errors.js";
import { safeYouTubeReason } from "./youtubeErrors.js";
import type { AccountProvider, AccountPage, PageParams, PlaylistItemsParams, RawChannel, RawPlaylist, RawVideo, SearchPage } from "./types.js";

const pageResult = <T>(items: T[], nextPageToken?: string, inspected = items.length): AccountPage<T> =>
  ({ items, nextPageToken, ...(inspected !== items.length ? { inspected } : {}) });

/** Read-only OAuth adapter. Tokens come from the FR-6 auth service (refreshed there) and stay in Node memory. */
export class YouTubeAccountProvider implements AccountProvider {
  constructor(private accessToken: () => string | undefined | Promise<string | undefined>, private fetchImpl: typeof fetch = fetch) {}

  async currentChannelId(): Promise<string> {
    const r = await this.get<{ items?: { id: string }[] }>("channels", { part: "id", mine: "true" }, true);
    if (r.items?.length !== 1 || !r.items[0]?.id) throw new AppError(ErrorCode.AUTH_REQUIRED, "Connect an account with a YouTube channel before saving or comparing snapshots.");
    return r.items[0].id;
  }

  private async get<T>(resource: string, params: Record<string, string | number | undefined>, fresh = false): Promise<T> {
    const token = await this.accessToken();
    if (!token) throw new AppError(ErrorCode.AUTH_REQUIRED, "Connect a Google account with youtube.readonly access before using account sources.");
    const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value));
    let response: Response;
    try {
      response = await this.fetchImpl(url, { headers: { accept: "application/json", authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000), redirect: "error", ...(fresh ? { cache: "no-store" } : {}) });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach YouTube account data. Check the connection and retry.", { reason: "network" });
    }
    if (response.status === 401) throw new AppError(ErrorCode.AUTH_REQUIRED, "Google account access expired or was revoked. Supply renewed youtube.readonly access and retry.");
    if (!response.ok) {
      // Never expose arbitrary upstream messages/reasons, which can contain private data.
      let reason = `http_${response.status}`;
      try {
        const body = await response.json() as { error?: { errors?: { reason?: string }[] } };
        reason = safeYouTubeReason(body.error?.errors?.[0]?.reason, response.status);
      } catch { /* status code is enough */ }
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube account data is unavailable. Check access permissions and retry.", { reason });
    }
    try { return await response.json() as T; }
    catch { throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube returned unreadable account data. Retry later.", { reason: "invalid_response" }); }
  }

  async videosList(ids: string[]): Promise<RawVideo[]> {
    if (!ids.length) return [];
    const r = await this.get<{ items?: RawVideo[] }>("videos", { part: "snippet,contentDetails,status", id: ids.join(",") });
    return r.items ?? [];
  }

  async likedVideosList(p: PageParams): Promise<AccountPage<RawVideo>> {
    const r = await this.get<{ items?: RawVideo[]; nextPageToken?: string }>("videos", { part: "snippet,contentDetails,status", myRating: "like", ...p });
    const items = r.items ?? [];
    return pageResult(items.filter((v) => typeof v?.id === "string" && Boolean(v.id)), r.nextPageToken, items.length);
  }

  async subscriptionsList(p: PageParams): Promise<AccountPage<RawChannel>> {
    const page = await this.get<{ items?: { snippet?: { resourceId?: { channelId?: string }; title?: string; description?: string; publishedAt?: string } }[]; nextPageToken?: string }>("subscriptions", { part: "snippet", mine: "true", ...p });
    const items = page.items ?? [];
    return pageResult(items.flatMap((item) => item.snippet?.resourceId?.channelId ? [{ id: item.snippet.resourceId.channelId, snippet: { title: item.snippet.title, description: item.snippet.description }, ...(item.snippet.publishedAt ? { subscribedAt: item.snippet.publishedAt } : {}) }] : []), page.nextPageToken, items.length);
  }

  async ownedPlaylistsList(p: PageParams): Promise<AccountPage<RawPlaylist>> {
    const r = await this.get<{ items?: RawPlaylist[]; nextPageToken?: string }>("playlists", { part: "snippet", mine: "true", ...p });
    const items = r.items ?? [];
    return pageResult(items.filter((v) => typeof v?.id === "string" && Boolean(v.id)), r.nextPageToken, items.length);
  }

  async playlistItemsList(p: PlaylistItemsParams): Promise<SearchPage> {
    const page = await this.get<{ items?: { contentDetails?: { videoId?: string }; snippet?: { publishedAt?: string } }[]; nextPageToken?: string }>("playlistItems", { part: "snippet,contentDetails", ...p });
    const items = page.items ?? [];
    const ids = items.flatMap((item) => item.contentDetails?.videoId ? [item.contentDetails.videoId] : []);
    const entries = items.flatMap((item) => item.contentDetails?.videoId ? [{ id: item.contentDetails.videoId, addedAt: item.snippet?.publishedAt }] : []);
    return { ids, nextPageToken: page.nextPageToken, ...(ids.length !== items.length ? { inspected: items.length } : {}), ...(entries.some((e) => e.addedAt) ? { entries } : {}) };
  }
}
