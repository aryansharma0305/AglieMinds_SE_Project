import { AppError } from "../core/errors.js";
import { SOURCE_UNAVAILABLE_REASONS } from "../providers/youtubeErrors.js";
import type { AccountPage, AccountProvider, PageParams, RawChannel, RawPlaylist } from "../providers/types.js";
import type { ProfileScorer, ProfileSource } from "../worker/scoringClient.js";
import { normaliseVideo, videoText, type Video } from "./catalog.js";

export const SOURCE_NAMES = ["likes", "subscriptions", "playlists"] as const;
export type SourceName = typeof SOURCE_NAMES[number];
export interface AccountSelection {
  sources: SourceName[];
  playlist_ids?: string[];
}
export interface RecommendationInput extends AccountSelection {
  topic?: string;
  language?: string;
  limit: number;
}
export interface SourceEvidence {
  source: SourceName;
  status: "contributing" | "empty" | "unavailable" | "not_selected";
  examined: number;
  used: number;
  duplicates: number;
  unavailable: number;
  missing_metadata: number;
  capped: boolean;
  weight: number;
  playlists_examined?: number;
  ownership_pages?: number;
}

const sourceUnavailable = (error: unknown) => error instanceof AppError &&
  SOURCE_UNAVAILABLE_REASONS.has(error.reason ?? "");

/** Cap raw entries before deduplication, including pages which repeat entries/tokens. */
async function collectPages<T>(read: (p: PageParams) => Promise<AccountPage<T>>, cap: number) {
  const items: T[] = [];
  const seen = new Set<string>();
  let token: string | undefined;
  let capped = false;
  let unavailable = 0;
  let examined = 0;
  let pages = 0;
  const maxPages = Math.ceil(cap / 50);
  do {
    let page: AccountPage<T>;
    try { page = await read({ maxResults: Math.min(50, cap - examined), pageToken: token }); }
    catch (error) {
      if (!sourceUnavailable(error)) throw error;
      unavailable++;
      break;
    }
    pages++;
    const remaining = cap - examined;
    items.push(...page.items.slice(0, remaining));
    const inspected = Math.min(remaining, Math.max(page.inspected ?? page.items.length, page.items.length));
    examined += inspected;
    unavailable += Math.max(0, inspected - page.items.length);
    const next = page.nextPageToken;
    capped = (page.inspected ?? page.items.length) > remaining || Boolean(next && (examined >= cap || seen.has(next) || pages >= maxPages));
    if (!next || examined >= cap || seen.has(next) || pages >= maxPages) break;
    seen.add(next);
    token = next;
  } while (true);
  return { items, examined, capped, unavailable };
}

/** Private per-call profile only; no account collections are persisted or returned. */
export async function collectAccountProfile(account: AccountProvider, scorer: Pick<ProfileScorer, "keywords"> | null, args: AccountSelection) {
  const sources: ProfileSource[] = [];
  const evidence: SourceEvidence[] = [];
  const excluded = new Set<string>();
  const searchTerms: string[][] = [];
  const records = { likes: new Map<string, Video>(), subscriptions: new Map<string, RawChannel>(), playlists: new Map<string, Video>() };
  const playlistDates = new Map<string, string>();
  for (const source of SOURCE_NAMES) {
    const summary: SourceEvidence = { source, status: "not_selected", examined: 0, used: 0, duplicates: 0, unavailable: 0, missing_metadata: 0, capped: false, weight: 0 };
    evidence.push(summary);
    if (!args.sources.includes(source)) continue;
    const docs = new Map<string, string>();
    const add = (id: string, text: string) => {
      if (docs.has(id)) { summary.duplicates++; return; }
      docs.set(id, text.trim());
    };

    if (source === "likes") {
      const page = await collectPages((p) => account.likedVideosList(p), 200);
      Object.assign(summary, { examined: page.examined, capped: page.capped, unavailable: page.unavailable });
      for (const video of page.items) {
        excluded.add(video.id);
        const normalised = normaliseVideo(video);
        if (!records.likes.has(video.id)) records.likes.set(video.id, normalised);
        add(video.id, videoText(normalised));
      }
    } else if (source === "subscriptions") {
      const page = await collectPages((p) => account.subscriptionsList(p), 100);
      Object.assign(summary, { examined: page.examined, capped: page.capped, unavailable: page.unavailable });
      for (const channel of page.items) {
        if (!records.subscriptions.has(channel.id)) records.subscriptions.set(channel.id, channel);
        add(channel.id, `${channel.snippet?.title ?? ""} ${channel.snippet?.description ?? ""}`);
      }
    } else {
      // Verify selection against mine=true. Without explicit IDs, use the first five owned lists.
      const wanted = args.playlist_ids ? new Set(args.playlist_ids) : null;
      const owned: RawPlaylist[] = [];
      const matched = new Set<string>();
      const tokens = new Set<string>();
      let token: string | undefined;
      summary.playlists_examined = 0;
      summary.ownership_pages = 0;
      do {
        let page: AccountPage<RawPlaylist>;
        try { page = await account.ownedPlaylistsList({ maxResults: wanted ? 50 : 5, pageToken: token }); }
        catch (error) {
          if (!sourceUnavailable(error)) throw error;
          summary.unavailable++;
          break;
        }
        summary.ownership_pages++;
        summary.unavailable += Math.max(0, (page.inspected ?? page.items.length) - page.items.length);
        for (const playlist of page.items) {
          if ((!wanted || wanted.has(playlist.id)) && !matched.has(playlist.id)) {
            if (owned.length < 5) { owned.push(playlist); matched.add(playlist.id); }
            else summary.capped = true;
          }
        }
        const next = page.nextPageToken;
        if (!wanted) {
          if (owned.length >= 5 || !next) {
            summary.capped ||= Boolean(next);
            break;
          }
        } else if (matched.size === wanted.size || !next) break;
        // Metadata-only ownership lookup is bounded separately from playlist-item inspection.
        if (next && (tokens.has(next) || summary.ownership_pages >= 20)) { summary.capped = true; break; }
        if (!next) break;
        tokens.add(next); token = next;
      } while (true);
      if (wanted) summary.unavailable += [...wanted].filter((id) => !matched.has(id)).length;
      for (const playlist of owned) {
        summary.playlists_examined++;
        const page = await collectPages(async (p) => {
          const r = await account.playlistItemsList({ ...p, playlistId: playlist.id });
          for (const entry of r.entries ?? []) {
            const old = playlistDates.get(entry.id);
            if (r.ids.slice(0, p.maxResults).includes(entry.id) && entry.addedAt && Number.isFinite(Date.parse(entry.addedAt)) && (!old || Date.parse(entry.addedAt) < Date.parse(old))) playlistDates.set(entry.id, entry.addedAt);
          }
          return { items: r.ids, nextPageToken: r.nextPageToken, inspected: r.inspected };
        }, 100);
        summary.examined += page.examined;
        summary.capped ||= page.capped;
        summary.unavailable += page.unavailable;
        for (const id of page.items) excluded.add(id);
        const unique = [...new Set(page.items)];
        summary.duplicates += page.items.length - unique.length;
        const videos = new Map<string, Video>();
        for (let i = 0; i < unique.length; i += 50) {
          const ids = unique.slice(i, i + 50);
          try {
            for (const video of await account.videosList(ids)) if (ids.includes(video.id)) videos.set(video.id, normaliseVideo(video));
          } catch (error) {
            if (!sourceUnavailable(error)) throw error;
            // Missing metadata is counted below; keep other accessible lists/batches.
          }
        }
        summary.unavailable += unique.length - videos.size;
        for (const id of unique) {
          const v = videos.get(id);
          if (v) { if (!records.playlists.has(id)) records.playlists.set(id, v); add(id, videoText(v)); }
        }
      }
    }
    const usable = [...docs].filter(([, text]) => text.length > 0);
    summary.missing_metadata = docs.size - usable.length;
    const terms = scorer ? await scorer.keywords(usable.map(([, text]) => text).join(" "), 3) : [];
    if (scorer ? usable.length && terms.length : records[source].size > 0) {
      summary.status = "contributing";
      summary.used = scorer ? usable.length : records[source].size;
      if (scorer) sources.push({ id: source, docs: usable.map(([, text], index) => ({ id: `${source}:${index}`, text })) });
      searchTerms.push(terms);
    } else summary.status = summary.unavailable ? "unavailable" : "empty";
  }
  for (const summary of evidence) if (summary.status === "contributing" && sources.length) summary.weight = 1 / sources.length;
  // Interleave each source's terms so discovery is not dominated by the largest collection.
  const terms = [...new Set(Array.from({ length: 3 }, (_, index) => searchTerms.flatMap((group) => group[index] ?? [])).flat())];
  return { sources, evidence, excluded, terms, records, playlistDates };
}
