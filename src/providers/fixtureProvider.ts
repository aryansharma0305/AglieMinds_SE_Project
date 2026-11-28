import { readFileSync } from "node:fs";
import type { RawVideo, SearchPage, SearchParams, YouTubeProvider } from "./types.js";

const tokens = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1);

/** Offline provider over synthetic sample data. Never touches the network. */
export class FixtureProvider implements YouTubeProvider {
  readonly name = "fixture";
  private videos: RawVideo[];

  constructor(source: string | { videos: RawVideo[] }) {
    this.videos = (typeof source === "string" ? (JSON.parse(readFileSync(source, "utf8")) as { videos: RawVideo[] }) : source).videos;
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
}
