/** Subset of YouTube Data API v3 shapes used by FR-1; live and fixture providers share them. */
export interface RawVideo {
  id: string;
  snippet?: {
    title?: string;
    description?: string;
    channelId?: string;
    channelTitle?: string;
    categoryId?: string;
    tags?: string[];
    publishedAt?: string;
    defaultLanguage?: string;
    defaultAudioLanguage?: string;
    liveBroadcastContent?: string;
  };
  contentDetails?: { duration?: string; regionRestriction?: { allowed?: string[]; blocked?: string[] } };
  status?: { privacyStatus?: string };
}

export interface SearchParams {
  q: string;
  maxResults: number;
  pageToken?: string;
  relevanceLanguage?: string;
}

export interface SearchPage {
  ids: string[];
  nextPageToken?: string;
  /** Raw entries inspected before dropping unusable/malformed IDs. */
  inspected?: number;
  /** One slot per raw playlist entry, including entries without usable IDs. */
  itemIds?: (string | null)[];
  totalResults?: number;
  entries?: { id: string; addedAt?: string }[];
}

export interface YouTubeProvider {
  readonly name: string;
  /** videos.list part=snippet,contentDetails,status; max 50 ids. */
  videosList(ids: string[]): Promise<RawVideo[]>;
  /** search.list part=id type=video. */
  searchVideos(p: SearchParams): Promise<SearchPage>;
}

export interface RawChannel {
  id: string;
  subscribedAt?: string;
  snippet?: { title?: string; description?: string; customUrl?: string };
  contentDetails?: { relatedPlaylists?: { uploads?: string } };
}

export interface ChannelSearchParams {
  q: string;
  maxResults: number;
  pageToken?: string;
}

export interface PlaylistItemsParams {
  playlistId: string;
  maxResults: number;
  pageToken?: string;
}

/** Public-data additions used by FR-2; keep adapters replaceable (DC-04). */
export interface ChannelProvider extends YouTubeProvider {
  channelsList(ref: { id: string } | { forHandle: string }): Promise<RawChannel[]>;
  searchChannels(params: ChannelSearchParams): Promise<SearchPage>;
  playlistItemsList(params: PlaylistItemsParams): Promise<SearchPage>;
}

export interface PageParams { maxResults: number; pageToken?: string }
export interface AccountPage<T> { items: T[]; nextPageToken?: string; inspected?: number }
export interface RawPlaylist { id: string; snippet?: { title?: string }; contentDetails?: { itemCount?: number } }

export interface ComparisonProvider extends YouTubeProvider {
  playlistsList(id: string): Promise<RawPlaylist[]>;
  /** Public entry reads must not fall through to account collections in fixtures. */
  publicPlaylistItemsList(params: PlaylistItemsParams): Promise<SearchPage>;
}

export type PlaylistPrivacy = "private" | "unlisted" | "public";

/** FR-5.10: the only YouTube writes this server makes (IF-10), plus owned read-back for verification. */
export interface PlaylistWriter {
  readonly name: string;
  /** playlists.insert */
  insertPlaylist(p: { title: string; description: string; privacyStatus: PlaylistPrivacy }, beforeWrite?: () => void): Promise<{ id: string }>;
  /** playlistItems.insert at an explicit position. */
  insertPlaylistItem(p: { playlistId: string; videoId: string; position: number }, beforeWrite?: () => void): Promise<{ id: string }>;
  /** playlists.list id=...; null when the playlist is not visible to the connected account. */
  getPlaylist(id: string): Promise<{ id: string; title: string; description: string; privacyStatus: string } | null>;
  /** playlistItems.list for an owned playlist; video IDs in playlist order. */
  listPlaylistItems(playlistId: string): Promise<string[]>;
}

/** Account reads are bound to the credential supplied by the server, never a tool argument. */
export interface AccountProvider {
  currentChannelId(): Promise<string>;
  /** Authorised metadata lookup, including private owned-playlist videos when accessible. */
  videosList(ids: string[]): Promise<RawVideo[]>;
  likedVideosList(params: PageParams): Promise<AccountPage<RawVideo>>;
  subscriptionsList(params: PageParams): Promise<AccountPage<RawChannel>>;
  ownedPlaylistsList(params: PageParams): Promise<AccountPage<RawPlaylist>>;
  playlistItemsList(params: PlaylistItemsParams): Promise<SearchPage>;
}
