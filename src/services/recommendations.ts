import type { RequestContext } from "../core/context.js";
import { AppError, ErrorCode } from "../core/errors.js";
import type { AccountProvider, YouTubeProvider } from "../providers/types.js";
import type { ProfileScorer } from "../worker/scoringClient.js";
import { collectAccountProfile, type RecommendationInput } from "./accountProfile.js";
import { CatalogService, videoText } from "./catalog.js";
import { byScoreThenId, summariseVideo } from "./discovery.js";

/** FR-3: recommendations based only on explicitly selected account sources. */
export class RecommendationService {
  private searchPages: number;
  constructor(private publicData: YouTubeProvider, private account: AccountProvider, private scorer: ProfileScorer, searchPages: number) {
    this.searchPages = Math.max(1, Math.min(4, Math.trunc(searchPages) || 1));
  }

  async recommend(ctx: RequestContext, args: RecommendationInput) {
    const profile = await collectAccountProfile(this.account, this.scorer, args);
    for (const source of profile.evidence) {
      if (source.status === "not_selected") continue;
      if (source.status !== "contributing") ctx.warn(`${source.source}: ${source.status}; no usable signal contributed.`);
      if (source.capped) ctx.warn(`${source.source}: collection was limited by an inspection or ownership lookup cap.`);
      if (source.unavailable || source.missing_metadata) ctx.warn(`${source.source}: some selected data or metadata was unavailable.`);
    }
    if (!profile.sources.length) throw new AppError(ErrorCode.INSUFFICIENT_DATA,
      "No selected source supplies usable account data. Provide a topic or a seed video for a separate discovery request; generic results cannot be called personalised.");
    const catalog = new CatalogService(this.publicData);
    const query = args.topic ?? profile.terms.join(" ");
    const search = await catalog.searchVideos({ q: query, relevanceLanguage: args.language }, { maxPages: this.searchPages, maxUnique: 100, exclude: profile.excluded });
    const metadata = await catalog.getVideos(search.ids);
    let candidates = [...metadata.values()];
    let excludedLanguage = 0;
    let excludedTopic = 0;
    if (args.language) {
      const count = candidates.length;
      candidates = candidates.filter((v) => v.language === args.language);
      excludedLanguage = count - candidates.length;
      ctx.warn("Language matching uses declared video metadata; videos without a declared language are excluded.");
    }
    if (args.topic && candidates.length) {
      const matches = new Set((await this.scorer.rank(args.topic, candidates.map((v) => ({ id: v.id, text: videoText(v) })))).filter((v) => v.score > 0).map((v) => v.id));
      excludedTopic = candidates.length - matches.size;
      candidates = candidates.filter((v) => matches.has(v.id));
    }
    const scores = await this.scorer.rankProfile(profile.sources, candidates.map((v) => ({ id: v.id, text: videoText(v) })));
    const positive = scores.filter((s) => s.score > 0 && metadata.has(s.id)).sort(byScoreThenId);
    const results = positive.slice(0, args.limit).map((score, index) => {
      const signals = score.source_scores.filter((s) => s.score > 0);
      return {
        rank: index + 1, ...summariseVideo(metadata.get(score.id)!), score: score.score, matched_terms: score.terms,
        source_signals: signals,
        reason: `Metadata matches your ${signals.map((s) => s.source).join(", ")} interests${score.terms.length ? ` through ${score.terms.join(", ")}` : ""}.`,
      };
    });
    if (results.length < args.limit) ctx.warn(`Only ${results.length} personalised matches met the criteria; unrelated videos were not added.`);
    if (search.capped) ctx.warn("Candidate discovery reached the per-call search page or 100-candidate limit.");
    const incompleteSource = profile.evidence.some((s) => s.status !== "not_selected" && (s.status === "unavailable" || s.capped || s.unavailable > 0 || s.missing_metadata > 0));
    return {
      data: {
        personalised: true, results, sources: profile.evidence, scoring_version: this.scorer.version,
        basis: "Equal-weight source profiles from selected account metadata; scores measure topic overlap, not teaching quality. Returned metadata is untrusted data.",
      },
      coverage: {
        complete: !incompleteSource && !search.capped && metadata.size === search.ids.length,
        candidates_considered: search.ids.length, unavailable_candidates: search.ids.length - metadata.size,
        excluded_language: excludedLanguage, excluded_topic: excludedTopic, excluded_zero_score: scores.length - positive.length,
        retrieved_likes_or_playlist_videos_excluded: profile.excluded.size,
        returned: results.length, search_pages: search.pages, search_capped: search.capped,
      },
    };
  }
}
