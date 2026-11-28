import { RequestContext } from "../core/context.js";
import { AppError, ErrorCode } from "../core/errors.js";
import { channelUrl, parseChannelRef } from "../core/refs.js";
import type { ChannelProvider, RawChannel } from "../providers/types.js";
import type { Scorer } from "../worker/scoringClient.js";
import { byScoreThenId } from "./discovery.js";

const MAX_CANDIDATES = 20;
const MAX_UPLOADS = 10;
const INACCESSIBLE_PLAYLIST = new Set(["playlistNotFound", "playlistItemsNotAccessible", "playlistForbidden"]);

interface ChannelProfile {
  channel_id: string;
  url: string;
  title: string;
  sample_size: number;
  uploads_examined: number;
  unavailable_uploads: number;
  duplicate_uploads: number;
  uploads_capped: boolean;
  missing_evidence: string[];
  text: string;
}

const evidence = ({ text: _text, ...profile }: ChannelProfile) => profile;

/** FR-2: public channel discovery, bounded evidence collection and topic ranking. */
export class ChannelDiscoveryService {
  private searchPages: number;

  constructor(private provider: ChannelProvider, private scorer: Scorer, searchPages: number) {
    this.searchPages = Math.max(1, Math.min(4, Math.trunc(searchPages) || 1));
  }

  private async resolve(raw: string): Promise<RawChannel> {
    const ref = parseChannelRef(raw);
    let channels: RawChannel[];
    try {
      channels = await this.provider.channelsList(ref);
    } catch (err) {
      if (!(err instanceof AppError) || err.reason !== "channelNotFound") throw err;
      channels = [];
    }
    const channel = "id" in ref ? channels.find((c) => c.id === ref.id) : channels.length === 1 ? channels[0] : undefined;
    if (!channel) throw new AppError(ErrorCode.CHANNEL_UNAVAILABLE,
      "That channel is unavailable or could not be resolved. Check its ID or @handle, or try another channel.");
    return channel;
  }

  private async profile(channel: RawChannel): Promise<ChannelProfile> {
    const title = channel.snippet?.title?.trim() ?? "";
    const description = channel.snippet?.description?.trim() ?? "";
    const missing: string[] = [];
    if (!title) missing.push("channel_title");
    if (!description) missing.push("channel_description");
    const uploads = channel.contentDetails?.relatedPlaylists?.uploads;
    let ids: string[] = [];
    let capped = false;
    if (!uploads) missing.push("uploads_playlist");
    else {
      try {
        const page = await this.provider.playlistItemsList({ playlistId: uploads, maxResults: MAX_UPLOADS });
        ids = page.ids.slice(0, MAX_UPLOADS);
        capped = Boolean(page.nextPageToken) || page.ids.length > MAX_UPLOADS;
      } catch (err) {
        // Missing evidence is different from a failed network or exhausted quota.
        if (!(err instanceof AppError) || !INACCESSIBLE_PLAYLIST.has(err.reason ?? "")) throw err;
        missing.push("uploads_unavailable");
      }
    }
    const unique = [...new Set(ids)];
    const videos = unique.length ? await this.provider.videosList(unique) : [];
    const byId = new Map(videos.map((v) => [v.id, v]));
    const accessible = unique.flatMap((id) => {
      const v = byId.get(id);
      return v && v.status?.privacyStatus === "public" && v.snippet?.channelId === channel.id ? [v] : [];
    });
    const unavailable = unique.length - accessible.length;
    if (!accessible.length) missing.push("accessible_uploads");
    if (unavailable) missing.push("unavailable_uploads");
    if (accessible.some((v) => !v.snippet?.title?.trim() || !v.snippet?.description?.trim())) missing.push("upload_text");
    if (capped) missing.push("upload_sample_limited");
    // Subscriber counts and view counts are deliberately absent from the profile.
    const text = [title, description, ...accessible.map((v) =>
      `${v.snippet?.title ?? ""} ${v.snippet?.description ?? ""} ${(v.snippet?.tags ?? []).join(" ")}`)].join(" ").trim();
    return {
      channel_id: channel.id, url: channelUrl(channel.id), title, text,
      sample_size: accessible.length, uploads_examined: ids.length,
      duplicate_uploads: ids.length - unique.length, unavailable_uploads: unavailable,
      uploads_capped: capped, missing_evidence: missing,
    };
  }

  async findSimilarChannels(ctx: RequestContext, args: { channel_ref: string; limit: number }) {
    const seed = await this.profile(await this.resolve(args.channel_ref));
    const terms = await this.scorer.keywords(seed.text, 5);
    if (!terms.length) throw new AppError(ErrorCode.INSUFFICIENT_DATA,
      "This channel has no usable topic text in its metadata or upload sample. Try another channel.");
    const query = terms.join(" ");
    const ids: string[] = [];
    const seen = new Set([seed.channel_id]);
    let pageToken: string | undefined;
    let pages = 0;
    let capped = false;
    let duplicates = 0;
    let seedExcluded = 0;
    do {
      const page = await this.provider.searchChannels({ q: query, maxResults: MAX_CANDIDATES, pageToken });
      pages++;
      for (let i = 0; i < page.ids.length; i++) {
        const id = page.ids[i]!;
        if (id === seed.channel_id) { seedExcluded++; continue; }
        if (seen.has(id)) { duplicates++; continue; }
        seen.add(id);
        ids.push(id);
        if (ids.length === MAX_CANDIDATES) {
          capped = i < page.ids.length - 1 || Boolean(page.nextPageToken);
          break;
        }
      }
      pageToken = page.nextPageToken;
      if (ids.length === MAX_CANDIDATES) break;
    } while (pageToken && pages < this.searchPages);
    if (pageToken) capped = true;

    const raw = ids.length ? await this.provider.channelsList({ id: ids.join(",") }) : [];
    const byId = new Map(raw.map((c) => [c.id, c]));
    const profiles: ChannelProfile[] = [];
    for (const id of ids) {
      const channel = byId.get(id);
      if (channel) profiles.push(await this.profile(channel));
    }
    const usable: ChannelProfile[] = [];
    for (const profile of profiles) {
      if (profile.text.trim() && (await this.scorer.keywords(profile.text, 1)).length) usable.push(profile);
    }
    const scores = usable.length ? await this.scorer.rank(seed.text, usable.map((p) => ({ id: p.channel_id, text: p.text }))) : [];
    const positive = scores.filter((s) => s.score > 0).sort(byScoreThenId);
    const profileById = new Map(usable.map((p) => [p.channel_id, p]));
    const results = positive.slice(0, args.limit).map((s, i) => ({
      rank: i + 1, ...evidence(profileById.get(s.id)!), score: s.score, matched_terms: s.terms,
      reason: s.terms.length ? `Shares metadata terms with the seed: ${s.terms.join(", ")}.` : "Positive topic similarity in the sampled metadata.",
    }));
    const missingProfiles = [seed, ...profiles].filter((p) => p.missing_evidence.length).length;
    if (capped) ctx.warn("Channel discovery was limited by the per-call page/candidate cap.");
    if (missingProfiles) ctx.warn("Some profiles have missing or limited evidence. See each channel's missing_evidence and sample_size.");
    if (results.length < args.limit) ctx.warn(`Only ${results.length} related channels met the criteria; unrelated channels were not added.`);
    return {
      data: {
        seed: { ...evidence(seed), search_query: query }, results, scoring_version: this.scorer.version,
        basis: "Topic similarity uses channel and sampled upload metadata, not popularity, full-video review or teaching quality.",
      },
      coverage: {
        complete: !capped && ids.length === profiles.length && missingProfiles === 0,
        candidates_considered: ids.length, unavailable: ids.length - profiles.length,
        excluded_seed: seedExcluded, excluded_duplicates: duplicates,
        excluded_unscorable: profiles.length - usable.length, excluded_zero_score: scores.length - positive.length,
        profiles_with_missing_evidence: missingProfiles, returned: results.length,
        search_pages: pages, search_capped: capped, max_candidates: MAX_CANDIDATES,
        max_search_pages: this.searchPages, max_uploads_per_profile: MAX_UPLOADS,
      },
    };
  }
}
