import { readFileSync } from "node:fs";
import type { RawVideo, RawChannel, SearchPage, SearchParams, ChannelSearchParams, PlaylistItemsParams, ChannelProvider } from "./types.js";

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);

interface FixtureData {
  videos: RawVideo[];
  channels?: RawChannel[];
  /** Video IDs in uploads-playlist order (newest first), including unavailable entries. */
  uploadPlaylists?: Record<string, string[]>;
}

/** Offline provider over synthetic sample data. Never touches the network. */
export class FixtureProvider implements ChannelProvider {
  readonly name = "fixture";
  private videos: RawVideo[];
  private channels: RawChannel[];
  private uploadPlaylists: Record<string, string[]>;

  constructor(source: string | FixtureData) {
    const data: FixtureData = typeof source === "string" ? JSON.parse(readFileSync(source, "utf8")) as FixtureData : source;
    this.videos = data.videos;
    this.channels = data.channels ?? [];
    this.uploadPlaylists = data.uploadPlaylists ?? {};
  }

  async videosList(ids: string[]): Promise<RawVideo[]> {
    const set = new Set(ids);
    return this.videos.filter((v) => set.has(v.id));
  }

  /** Keyword-overlap search, deterministic order, paged by offset. */
  async searchVideos(p: SearchParams): Promise<SearchPage> {
    const q = new Set(tokens(p.q));
    const ranked = this.videos
      .filter((v) => v.status?.privacyStatus === "public")
      .map((v) => ({ id: v.id, s: tokens(`${v.snippet?.title} ${v.snippet?.description} ${(v.snippet?.tags ?? []).join(" ")}`).filter((t) => q.has(t)).length }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.id.localeCompare(b.id));
    const start = p.pageToken ? Number(p.pageToken) : 0;
    const end = start + p.maxResults;
    return { ids: ranked.slice(start, end).map((x) => x.id), nextPageToken: end < ranked.length ? String(end) : undefined };
  }

  async channelsList(ref: { id: string } | { forHandle: string }): Promise<RawChannel[]> {
    if ("forHandle" in ref) return this.channels.filter((c) => c.snippet?.customUrl?.toLowerCase() === ref.forHandle.toLowerCase());
    const ids = new Set(ref.id.split(","));
    return this.channels.filter((c) => ids.has(c.id));
  }

  async searchChannels(p: ChannelSearchParams): Promise<SearchPage> {
    const q = new Set(tokens(p.q));
    const ids = this.channels.map((c) => ({
      id: c.id, score: tokens(`${c.snippet?.title ?? ""} ${c.snippet?.description ?? ""}`).filter((t) => q.has(t)).length,
    })).filter((c) => c.score > 0).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).map((c) => c.id);
    return this.page(ids, p.maxResults, p.pageToken);
  }

  async playlistItemsList(p: PlaylistItemsParams): Promise<SearchPage> {
    return this.page(this.uploadPlaylists[p.playlistId] ?? [], p.maxResults, p.pageToken);
  }

  private page(ids: string[], maxResults: number, pageToken?: string): SearchPage {
    const start = pageToken ? Number(pageToken) : 0;
    const end = start + maxResults;
    return { ids: ids.slice(start, end), nextPageToken: end < ids.length ? String(end) : undefined };
  }
}
