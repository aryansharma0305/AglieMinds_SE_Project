import { AppError, ErrorCode } from "../core/errors.js";
import { videoUrl } from "../core/refs.js";
import { parseIsoDuration, primarySubtag } from "../core/text.js";
import type { RawVideo, YouTubeProvider } from "../providers/types.js";

/** Normalised video metadata (FR-1.1). Unknown values stay null, never 0. */
export interface Video {
  id: string;
  url: string;
  title: string;
  description: string;
  channel_id: string | null;
  channel_title: string | null;
  category_id: string | null;
  tags: string[];
  published_at: string | null;
  duration_seconds: number | null;
  language: string | null;
}

export function normaliseVideo(v: RawVideo): Video {
  const s = v.snippet ?? {};
  return {
    id: v.id,
    url: videoUrl(v.id),
    title: s.title ?? "",
    description: s.description ?? "",
    channel_id: s.channelId ?? null,
    channel_title: s.channelTitle ?? null,
    category_id: s.categoryId ?? null,
    tags: s.tags ?? [],
    published_at: s.publishedAt ?? null,
    duration_seconds: parseIsoDuration(v.contentDetails?.duration),
    // FR-1.5 language rule: defaultAudioLanguage first, then defaultLanguage.
    language: primarySubtag(s.defaultAudioLanguage) ?? primarySubtag(s.defaultLanguage),
  };
}

/** Text used for TF-IDF: title weighted twice, then tags and description. */
export const videoText = (v: Video) => `${v.title} ${v.title} ${v.tags.join(" ")} ${v.description}`;

/** Thin access to video metadata and search via the provider. */
export class CatalogService {
  constructor(private provider: YouTubeProvider) {}

  async getVideos(ids: string[]): Promise<Map<string, Video>> {
    const unique = [...new Set(ids)];
    const out = new Map<string, Video>();
    for (let i = 0; i < unique.length; i += 50) {
      for (const r of await this.provider.videosList(unique.slice(i, i + 50))) out.set(r.id, normaliseVideo(r));
    }
    return out;
  }

  async getVideo(id: string): Promise<Video> {
    const v = (await this.getVideos([id])).get(id);
    if (!v) throw new AppError(ErrorCode.VIDEO_UNAVAILABLE, "That video does not exist, is private, or was removed. Check the link and try another video.");
    return v;
  }

  /** FR-1.2: paged search returning unique IDs, capped by pages and candidate count. */
  async searchVideos(
    base: { q: string; relevanceLanguage?: string },
    opts: { maxPages: number; maxUnique: number; exclude: Set<string> },
  ): Promise<{ ids: string[]; pages: number; capped: boolean }> {
    const ids: string[] = [];
    const seen = new Set(opts.exclude);
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const page = await this.provider.searchVideos({ ...base, maxResults: 50, pageToken });
      pages++;
      for (const id of page.ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
        if (ids.length >= opts.maxUnique) return { ids, pages, capped: true };
      }
      pageToken = page.nextPageToken;
    } while (pageToken && pages < opts.maxPages);
    return { ids, pages, capped: Boolean(pageToken) };
  }
}
