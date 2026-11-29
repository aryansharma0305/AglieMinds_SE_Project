import { AppError, ErrorCode } from "../core/errors.js";
import { safeYouTubeReason } from "./youtubeErrors.js";
import type { RawVideo, RawChannel, SearchPage, SearchParams, ChannelSearchParams, PlaylistItemsParams, ChannelProvider, ComparisonProvider, RawPlaylist } from "./types.js";

const BASE = "https://www.googleapis.com/youtube/v3";
const TIMEOUT_MS = 8000;

/** Live YouTube Data API v3 provider using an API key for public data. */
export class YouTubeApiProvider implements ChannelProvider, ComparisonProvider {
  readonly name = "youtube-data-api-v3";

  constructor(private apiKey: string, private fetchImpl: typeof fetch = fetch) {}

  private async get<T>(resource: string, params: Record<string, string | number | undefined>): Promise<T> {
    const url = new URL(`${BASE}/${resource}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));
    url.searchParams.set("key", this.apiKey);
    let res: Response;
    try {
      res = await this.fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } });
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "Could not reach YouTube. Check network connectivity and retry.", { reason: "network" });
    }
    if (!res.ok) {
      let reason = `http_${res.status}`;
      try {
        const body = (await res.json()) as { error?: { errors?: { reason?: string }[] } };
        reason = safeYouTubeReason(body.error?.errors?.[0]?.reason, res.status);
      } catch {
        /* ignore */
      }
      throw new AppError(ErrorCode.PROVIDER_FAILURE, "YouTube rejected the request. Check access, quota and request settings before retrying.", { reason });
    }
    return (await res.json()) as T;
  }

  async videosList(ids: string[]): Promise<RawVideo[]> {
    if (ids.length === 0) return [];
    const r = await this.get<{ items?: RawVideo[] }>("videos", { part: "snippet,contentDetails,status", id: ids.join(",") });
    return r.items ?? [];
  }

  async searchVideos(p: SearchParams): Promise<SearchPage> {
    const r = await this.get<{ items?: { id?: { videoId?: string } }[]; nextPageToken?: string }>("search", {
      part: "id",
      type: "video",
      q: p.q,
      maxResults: p.maxResults,
      pageToken: p.pageToken,
      relevanceLanguage: p.relevanceLanguage,
      safeSearch: "moderate",
    });
    return { ids: (r.items ?? []).map((i) => i.id?.videoId).filter((x): x is string => Boolean(x)), inspected: (r.items ?? []).length, nextPageToken: r.nextPageToken };
  }

  async channelsList(ref: { id: string } | { forHandle: string }): Promise<RawChannel[]> {
    const r = await this.get<{ items?: RawChannel[] }>("channels", { part: "snippet,contentDetails", ...ref, maxResults: 50 });
    return r.items ?? [];
  }

  async searchChannels(p: ChannelSearchParams): Promise<SearchPage> {
    const r = await this.get<{ items?: { id?: { channelId?: string } }[]; nextPageToken?: string }>("search", {
      part: "snippet", type: "channel", q: p.q, maxResults: p.maxResults, pageToken: p.pageToken, order: "relevance",
    });
    return { ids: (r.items ?? []).flatMap((i) => i.id?.channelId ? [i.id.channelId] : []), nextPageToken: r.nextPageToken };
  }

  async playlistsList(id: string): Promise<RawPlaylist[]> {
    const r = await this.get<{ items?: RawPlaylist[] }>("playlists", { part: "snippet,contentDetails", id });
    return r.items ?? [];
  }

  async playlistItemsList(p: PlaylistItemsParams): Promise<SearchPage> {
    const page = await this.publicPlaylistItemsList(p);
    return { ids: page.ids, nextPageToken: page.nextPageToken };
  }

  async publicPlaylistItemsList(p: PlaylistItemsParams): Promise<SearchPage> {
    const r = await this.get<{ items?: unknown[]; nextPageToken?: string; pageInfo?: { totalResults?: number } }>("playlistItems", {
      part: "contentDetails", playlistId: p.playlistId, maxResults: p.maxResults, pageToken: p.pageToken,
    });
    // Every raw position consumes the comparison cap, including malformed/unavailable slots.
    const itemIds = (r.items ?? []).map(item => {
      if (!item || typeof item !== "object") return null;
      const details = (item as { contentDetails?: unknown }).contentDetails;
      if (!details || typeof details !== "object") return null;
      const id = (details as { videoId?: unknown }).videoId;
      return typeof id === "string" && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
    });
    return { ids: itemIds.filter((id): id is string => id !== null), itemIds, inspected: itemIds.length,
      totalResults: r.pageInfo?.totalResults, nextPageToken: r.nextPageToken };
  }
}
