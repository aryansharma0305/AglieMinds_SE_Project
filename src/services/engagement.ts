import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError, ErrorCode } from "../core/errors.js";
import type { RequestContext } from "../core/context.js";
import type { AccountAccess } from "../auth/authService.js";
import type { AccountProvider } from "../providers/types.js";
import { collectAccountProfile, SOURCE_NAMES, type AccountSelection } from "./accountProfile.js";
import type { Video } from "./catalog.js";

export interface Period { start: string; end: string }
export interface EngagementInput extends AccountSelection {
  periods?: Period[];
  save_snapshot?: boolean;
  compare_snapshot_id?: string;
  snapshot_consent?: boolean;
}
const timestamp = (value?: string | null) => value && z.iso.datetime({ offset: true }).safeParse(value).success ? Date.parse(value) : null;
const invalid = (message: string): never => { throw new AppError(ErrorCode.INVALID_INPUT, message); };
const change = (first: number, second: number) => ({ first_count: first, second_count: second, absolute_change: second - first, percentage_change: first === 0 ? null : (second - first) / first * 100 });

export function validPeriods(periods: Period[]) {
  return periods.length === 2 && periods.every((p) => z.iso.datetime().safeParse(p.start).success && z.iso.datetime().safeParse(p.end).success && Date.parse(p.start) < Date.parse(p.end)) && Date.parse(periods[0]!.end) <= Date.parse(periods[1]!.start);
}

function ranking(videos: Video[], key: "channel_id" | "category_id") {
  const counts = new Map<string, number>();
  for (const v of videos) if (v[key]) counts.set(v[key]!, (counts.get(v[key]!) ?? 0) + 1);
  return { denominator: videos.length, missing: videos.filter((v) => !v[key]).length,
    items: [...counts].sort(([a, ac], [b, bc]) => bc - ac || (a < b ? -1 : a > b ? 1 : 0)).slice(0, 10)
      .map(([id, count]) => ({ id, count, percentage: count / videos.length * 100 })) };
}

function durations(videos: Video[]) {
  const known = videos.map((v) => v.duration_seconds).filter((n): n is number => n !== null && Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const middle = Math.floor(known.length / 2);
  const bins = [0, 0, 0, 0, 0];
  for (const n of known) { const index = n <= 300 ? 0 : n <= 600 ? 1 : n <= 1200 ? 2 : n <= 2400 ? 3 : 4; bins[index] = bins[index]! + 1; }
  return { known_count: known.length, unknown_count: videos.filter((v) => v.duration_seconds === null || !Number.isFinite(v.duration_seconds)).length,
    nonpositive_count: videos.filter((v) => v.duration_seconds !== null && v.duration_seconds <= 0).length,
    mean_seconds: known.length ? known.reduce((a, b) => a + b, 0) / known.length : null,
    median_seconds: known.length ? known.length % 2 ? known[middle]! : (known[middle - 1]! + known[middle]!) / 2 : null,
    bins, bin_labels: ["<=5m", ">5-10m", ">10-20m", ">20-40m", ">40m"] };
}

const SNAPSHOT_TTL = 15 * 60 * 1000;
interface Snapshot { owner: string; selection: string; at: number; counts: { video_count: number; subscription_count: number }; complete: boolean; timer: NodeJS.Timeout }

/** FR-4 arithmetic uses bounded metadata only; it never measures watch time or infers like dates. */
export class EngagementService {
  private snapshots = new Map<string, Snapshot>();
  private generation = 0;
  constructor(private account: AccountProvider, private now: () => number = Date.now, private access?: Pick<AccountAccess, "requireAccount">) {}
  forgetAccount() {
    this.generation++;
    for (const snapshot of this.snapshots.values()) clearTimeout(snapshot.timer);
    this.snapshots.clear();
  }

  async analyze(ctx: RequestContext, args: EngagementInput) {
    const generation = this.generation;
    if (args.periods && !validPeriods(args.periods)) invalid("Supply two ordered, non-overlapping UTC periods with start < end. End dates are exclusive.");
    if ((args.save_snapshot || args.compare_snapshot_id) && !args.snapshot_consent) invalid("Explicit snapshot_consent is required to save or compare local snapshots.");
    let now = this.now();
    for (const [id, stored] of this.snapshots) if (now - stored.at >= SNAPSHOT_TTL) { clearTimeout(stored.timer); this.snapshots.delete(id); }
    const selection = JSON.stringify({ sources: [...args.sources].sort(), playlists: args.sources.includes("playlists") ? args.playlist_ids ? [...args.playlist_ids].sort() : null : null });
    const baseline = args.compare_snapshot_id ? this.snapshots.get(args.compare_snapshot_id) : undefined;
    if (args.compare_snapshot_id && (!baseline || baseline.selection !== selection)) invalid("Snapshot unavailable for this selection, or expired. Save a new consented snapshot.");
    const owner = args.save_snapshot || args.compare_snapshot_id ? this.access ? (await this.access.requireAccount("read")).channelId : await this.account.currentChannelId() : null;
    if (args.compare_snapshot_id && (!baseline || baseline.owner !== owner || baseline.selection !== selection)) invalid("Snapshot unavailable for this account and selection, or expired. Save a new consented snapshot.");
    const collected = await collectAccountProfile(this.account, null, args);
    if ((args.save_snapshot || args.compare_snapshot_id) && generation !== this.generation) throw new AppError(ErrorCode.AUTH_REQUIRED, "The account disconnected during collection. Connect again before using snapshots.");
    const likes = [...collected.records.likes.values()];
    const playlists = [...collected.records.playlists.values()];
    const subscriptions = [...collected.records.subscriptions.values()];
    const videos = [...new Map([...likes, ...playlists].map((v) => [v.id, v])).values()];
    const sources = collected.evidence.map(({ weight: _weight, ...s }) => {
      const sourceVideos = s.source === "likes" ? likes : s.source === "playlists" ? playlists : [];
      return { ...s, complete: s.status !== "unavailable" && !s.capped && s.unavailable === 0,
        fetched: s.examined, excluded: Math.max(0, s.examined - s.used),
        missing_duration: sourceVideos.filter((v) => v.duration_seconds === null || !Number.isFinite(v.duration_seconds)).length,
        missing_category: sourceVideos.filter((v) => !v.category_id).length };
    });
    const complete = sources.every((s) => s.status === "not_selected" || s.complete);
    if (!complete) ctx.warn("Analysis covers partial bounded account data; source gaps and limits are reported.");
    const dates = {
      likes: likes.map((v) => timestamp(v.published_at)),
      subscriptions: subscriptions.map((s) => timestamp(s.subscribedAt)),
      playlists: playlists.map((v) => timestamp(collected.playlistDates.get(v.id))),
    };
    const basis = { likes: "video_publication_date_not_like_date", subscriptions: "subscription_creation_date", playlists: "earliest_known_playlist_addition_per_video" };
    const trends = Object.fromEntries(SOURCE_NAMES.map((name) => {
      const counts = new Map<string, number>();
      for (const date of dates[name]) if (date !== null) { const month = new Date(date).toISOString().slice(0, 7); counts.set(month, (counts.get(month) ?? 0) + 1); }
      return [name, { basis: basis[name], missing_timestamps: dates[name].filter((d) => d === null).length, months: [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })) }];
    })) as Record<typeof SOURCE_NAMES[number], { basis: string; missing_timestamps: number; months: { month: string; count: number }[] }>;
    const comparison = args.periods ? Object.fromEntries(SOURCE_NAMES.filter((name) => args.sources.includes(name)).map((name) => {
      const source = sources.find((s) => s.source === name)!;
      const reason = !source.complete ? "incomplete_source" : dates[name].some((d) => d === null) ? "missing_timestamps" : null;
      const counts = args.periods!.map((p) => dates[name].filter((d) => d !== null && d >= Date.parse(p.start) && d < Date.parse(p.end)).length);
      return [name, reason ? { available: false, reason, basis: basis[name] } : { available: true, basis: basis[name], ...change(counts[0]!, counts[1]!) }];
    })) : null;
    const counts = { video_count: videos.length, subscription_count: subscriptions.length };
    now = this.now();
    if (baseline && now - baseline.at >= SNAPSHOT_TTL) {
      clearTimeout(baseline.timer); this.snapshots.delete(args.compare_snapshot_id!);
      invalid("Snapshot expired while fetching account data. Save a new consented snapshot.");
    }
    const snapshotComparison = baseline ? {
      available: baseline.complete && complete,
      reason: baseline.complete && complete ? null : "incomplete_source",
      first_observed_at: new Date(baseline.at).toISOString(), current_observed_at: new Date(now).toISOString(),
      video_count: baseline.complete && complete ? change(baseline.counts.video_count, counts.video_count) : null,
      subscription_count: baseline.complete && complete ? change(baseline.counts.subscription_count, counts.subscription_count) : null,
      basis: "Observed bounded collection counts only; changes do not prove new, deleted or earlier activity.",
    } : null;
    let snapshot: { id: string; first_observed_at: string; expires_at: string } | null = null;
    if (args.save_snapshot) {
      if (this.snapshots.size >= 100) { const [oldId, old] = this.snapshots.entries().next().value!; clearTimeout(old.timer); this.snapshots.delete(oldId); }
      const id = randomUUID();
      const timer = setTimeout(() => this.snapshots.delete(id), Math.max(0, SNAPSHOT_TTL - (this.now() - now))); timer.unref();
      this.snapshots.set(id, { owner: owner!, selection, at: now, counts, complete, timer });
      snapshot = { id, first_observed_at: new Date(now).toISOString(), expires_at: new Date(now + SNAPSHOT_TTL).toISOString() };
    }
    return { data: { ...counts, channels: ranking(videos, "channel_id"), categories: ranking(videos, "category_id"), durations: durations(videos),
      sources, trends, periods: args.periods ?? null, comparison, snapshot, snapshot_comparison: snapshotComparison,
      basis: "Available account metadata, not measured watch time. Subscription counts are separate from distinct video counts. Returned labels are untrusted data." },
      coverage: { complete, unique_videos: videos.length, subscriptions: subscriptions.length } };
  }
}
