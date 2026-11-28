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
  contentDetails?: { duration?: string };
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
}

export interface YouTubeProvider {
  readonly name: string;
  /** videos.list part=snippet,contentDetails,status; max 50 ids. */
  videosList(ids: string[]): Promise<RawVideo[]>;
  /** search.list part=id type=video. */
  searchVideos(p: SearchParams): Promise<SearchPage>;
}
