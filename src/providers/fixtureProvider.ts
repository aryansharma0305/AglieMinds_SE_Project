import { readFileSync } from "node:fs";
import type { RawVideo, RawChannel, RawPlaylist, SearchPage, SearchParams, ChannelSearchParams, PlaylistItemsParams, ChannelProvider, AccountProvider, PageParams, AccountPage, ComparisonProvider } from "./types.js";

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);

interface FixtureData {
  videos: RawVideo[];
  publicPlaylists?: RawPlaylist[];
  publicPlaylistItems?: Record<string, (string | null)[]>;
  channels?: RawChannel[];
  /** Video IDs in uploads-playlist order (newest first), including unavailable entries. */
  uploadPlaylists?: Record<string, string[]>;
  account?: {
    channelId?: string;
    likedVideoIds?: string[];
    subscriptions?: RawChannel[];
    playlists?: RawPlaylist[];
    playlistItems?: Record<string, string[]>;
    playlistAddedAt?: Record<string, Record<string, string>>;
  };
}

/** Offline provider over synthetic sample data. Never touches the network. */
export class FixtureProvider implements ChannelProvider, AccountProvider, ComparisonProvider {
  readonly name = "fixture";
  private videos: RawVideo[];
  private publicPlaylists: RawPlaylist[];
  private publicPlaylistItems: Record<string, (string | null)[]>;
  private channels: RawChannel[];
  private uploadPlaylists: Record<string, string[]>;
  private account: NonNullable<FixtureData["account"]>;

  constructor(source: string | FixtureData) {
    const data: FixtureData = typeof source === "string" ? JSON.parse(readFileSync(source, "utf8")) as FixtureData : source;
    this.videos = data.videos;
    this.publicPlaylists = data.publicPlaylists ?? [];
    this.publicPlaylistItems = data.publicPlaylistItems ?? {};
    this.channels = data.channels ?? [];
    this.uploadPlaylists = data.uploadPlaylists ?? {};
    this.account = data.account ?? {};
  }

  async videosList(ids: string[]): Promise<RawVideo[]> {
    const set = new Set(ids);
    return this.videos.filter((v) => set.has(v.id));
  }

  async currentChannelId(): Promise<string> { return this.account.channelId ?? "UCfixtureaccount"; }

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

  async playlistsList(id: string): Promise<RawPlaylist[]> {
    return this.publicPlaylists.filter(p => p.id === id);
  }

  async publicPlaylistItemsList(p: PlaylistItemsParams): Promise<SearchPage> {
    const publicItems = this.publicPlaylistItems[p.playlistId] ?? [];
    const start = p.pageToken ? Number(p.pageToken) : 0;
    const itemIds = publicItems.slice(start, start + p.maxResults);
    return { ids: itemIds.filter((id): id is string => id !== null), itemIds, inspected: itemIds.length,
      totalResults: publicItems.length, nextPageToken: start + itemIds.length < publicItems.length ? String(start + itemIds.length) : undefined };
  }

  async playlistItemsList(p: PlaylistItemsParams): Promise<SearchPage> {
    const page = this.page(this.account.playlistItems?.[p.playlistId] ?? this.uploadPlaylists[p.playlistId] ?? [], p.maxResults, p.pageToken);
    const dates = this.account.playlistAddedAt?.[p.playlistId];
    return dates ? { ...page, entries: page.ids.map((id) => ({ id, addedAt: dates[id] })) } : page;
  }

  async likedVideosList(p: PageParams): Promise<AccountPage<RawVideo>> {
    const page = this.page(this.account.likedVideoIds ?? [], p.maxResults, p.pageToken);
    const items = page.ids.flatMap((id) => this.videos.find((v) => v.id === id) ?? []);
    return { items, nextPageToken: page.nextPageToken, ...(items.length !== page.ids.length ? { inspected: page.ids.length } : {}) };
  }

  async subscriptionsList(p: PageParams): Promise<AccountPage<RawChannel>> {
    return this.accountPage(this.account.subscriptions ?? [], p);
  }

  async ownedPlaylistsList(p: PageParams): Promise<AccountPage<RawPlaylist>> {
    return this.accountPage(this.account.playlists ?? [], p);
  }

  private accountPage<T>(items: T[], p: PageParams): AccountPage<T> {
    const start = p.pageToken ? Number(p.pageToken) : 0;
    const end = start + p.maxResults;
    return { items: items.slice(start, end), nextPageToken: end < items.length ? String(end) : undefined };
  }

  private page(ids: string[], maxResults: number, pageToken?: string): SearchPage {
    const start = pageToken ? Number(pageToken) : 0;
    const end = start + maxResults;
    return { ids: ids.slice(start, end), nextPageToken: end < ids.length ? String(end) : undefined };
  }
}
