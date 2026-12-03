import { createHash } from "node:crypto";
import { randomToken } from "../auth/oauth.js";
import type { RequestContext } from "../core/context.js";
import { AppError, ErrorCode } from "../core/errors.js";
import { parsePlaylistRef, parseVideoRef, playlistUrl, videoUrl } from "../core/refs.js";
import type { ComparisonProvider, RawVideo } from "../providers/types.js";
import { checkDeadline } from "../quota/scope.js";

/** Quiz material lives in memory only and expires; the SRS gives no exact period, so 30 minutes. */
export const MATERIAL_TTL_MS = 30 * 60_000;
/** FR-11.1: a playlist source covers at most its first 100 entries. */
export const MAX_QUIZ_ENTRIES = 100;
export const MIN_MATERIAL_CHARS = 40;
export const MAX_MATERIAL_CHARS = 100_000;
export const MAX_TOTAL_MATERIAL_CHARS = 400_000;
export const MIN_EXCERPT_CHARS = 12;
const MAX_MATERIALS_PER_OWNER = 20;
const LETTERS = ["A", "B", "C", "D"] as const;
const UNAVAILABLE_REASONS = new Set(["playlistNotFound", "playlistItemsNotAccessible", "playlistForbidden", "forbidden"]);

export type SourceType = "transcript" | "notes";
export interface QuizSourceRef { kind: "video" | "playlist"; ref: string }
export interface MaterialInput { video_id: string; source_type: SourceType; text: string }
export interface PrepareQuizInput { source: QuizSourceRef; materials: MaterialInput[]; question_count: number }

export interface DraftQuestion {
  question?: string;
  choices?: string[];
  answer_index?: number;
  explanation?: string;
  sources?: { evidence_id?: string; excerpt?: string }[];
}
export interface ValidateQuizInput { material_id: string; questions: DraftQuestion[] }

export interface FieldError { path: string; code: string; message: string }

/** Who may use a material: the connected channel, or the MCP session that prepared it while disconnected (NFR-SEC-02). */
type Owner = { kind: "channel"; channelId: string } | { kind: "session"; session: string };

interface Evidence {
  evidence_id: string;
  video_id: string;
  video_title: string;
  source_type: SourceType;
  sha256: string;
  characters: number;
  /** Whitespace-collapsed text used for exact excerpt matching. */
  searchable: string;
}

interface Material {
  material_id: string;
  owner: Owner;
  created_at: number;
  expires_at: number;
  question_count: number;
  source: { kind: QuizSourceRef["kind"]; id: string; title: string; url: string };
  evidence: Evidence[];
  validated_at: number | null;
}

/** Account lookup for ownership; null while disconnected. */
export interface QuizOwnerSource { currentChannelId(): Promise<string | null> }

/** Unicode NFC, unified quotes/dashes are NOT changed: excerpts must be exact apart from whitespace runs. */
const collapse = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const canonical = (s: string) => collapse(s).toLowerCase().replace(/[.?!:;,]+$/, "");
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

/** Distinct sentences of at least four words: a rough count of separate facts available (FR-11.2). */
export function distinctSentences(texts: string[]): number {
  const seen = new Set<string>();
  for (const t of texts) {
    for (const part of t.normalize("NFC").split(/(?<=[.!?])\s+|\n+/)) {
      const s = canonical(part);
      if (s.split(" ").filter((w) => /\p{L}|\p{N}/u.test(w)).length >= 4) seen.add(s);
    }
  }
  return seen.size;
}

/**
 * FR-11: binds user-supplied transcripts/notes to the videos of one source, then checks quiz drafts written by
 * the AI client against that exact text. No captions are fetched, no language model is called, and nothing on
 * YouTube changes (FR-11.4).
 */
export class QuizService {
  private materials = new Map<string, Material>();
  private now: () => number;

  constructor(private provider: ComparisonProvider, private owners: QuizOwnerSource, now?: () => number) {
    this.now = now ?? Date.now;
  }

  /** FR-6.5: quizzes owned by a disconnected channel are deleted with its other account records. */
  forgetChannel(channelId: string | null) {
    for (const [id, m] of this.materials) {
      if (m.owner.kind === "channel" && (channelId === null || m.owner.channelId === channelId)) this.materials.delete(id);
    }
  }

  /** NFR-SEC-02: quizzes prepared without login end with the MCP session that owns them. */
  forgetSession(session: string) {
    for (const [id, m] of this.materials) if (m.owner.kind === "session" && m.owner.session === session) this.materials.delete(id);
  }

  // ---------------------------------------------------------------- prepare_quiz (FR-11.1)

  async prepare(ctx: RequestContext, session: string, input: PrepareQuizInput) {
    this.prune();
    const owner = await this.ownerFor(session);
    const src = await this.resolve(ctx, input.source);

    const errors: FieldError[] = [];
    const evidence: Evidence[] = [];
    const seen = new Set<string>();
    let total = 0;
    input.materials.forEach((m, i) => {
      const path = `materials[${i}]`;
      const text = m.text.normalize("NFC").trim();
      total += text.length;
      if (!src.accessible.has(m.video_id)) {
        errors.push(src.entries.includes(m.video_id)
          ? { path: `${path}.video_id`, code: "video_unavailable", message: "This video is in the source but is private or unavailable, so text cannot be bound to it." }
          : { path: `${path}.video_id`, code: "outside_source", message: `This video is not in the selected ${src.kind}${src.kind === "playlist" ? " (first 100 entries)" : ""}. Materials must belong to the source.` });
      }
      if (text.length < MIN_MATERIAL_CHARS) errors.push({ path: `${path}.text`, code: "too_short", message: `Supply at least ${MIN_MATERIAL_CHARS} characters of transcript or notes.` });
      else if (text.length > MAX_MATERIAL_CHARS) errors.push({ path: `${path}.text`, code: "too_long", message: `Each text may have at most ${MAX_MATERIAL_CHARS} characters.` });
      else if (!/\p{L}/u.test(text)) errors.push({ path: `${path}.text`, code: "no_text", message: "The text contains no words." });
      const hash = sha256(text);
      if (seen.has(`${m.video_id}#${hash}`)) errors.push({ path: `${path}.text`, code: "duplicate", message: "The same text was already supplied for this video." });
      seen.add(`${m.video_id}#${hash}`);
      evidence.push({
        evidence_id: `ev${i + 1}`, video_id: m.video_id, video_title: src.titles.get(m.video_id) ?? "", source_type: m.source_type,
        sha256: hash, characters: text.length, searchable: collapse(text),
      });
    });
    if (total > MAX_TOTAL_MATERIAL_CHARS) errors.push({ path: "materials", code: "too_long", message: `All texts together may have at most ${MAX_TOTAL_MATERIAL_CHARS} characters.` });
    if (errors.length) {
      throw new AppError(ErrorCode.INVALID_INPUT, `The supplied materials have ${errors.length} problem(s). Fix the listed fields and call prepare_quiz again. Nothing was saved.`, { details: { errors } });
    }

    // FR-11.2: too few separate facts means asking for more material or fewer questions, not padding.
    const facts = distinctSentences(input.materials.map((m) => m.text));
    if (facts < input.question_count) {
      throw new AppError(ErrorCode.INSUFFICIENT_DATA,
        `The supplied text has about ${facts} distinct statements, not enough for ${input.question_count} questions. Add more transcript or notes, or ask for at most ${Math.max(1, facts)} question(s). Nothing was saved.`,
        { coverage: { distinct_sentences: facts } });
    }

    const owned = [...this.materials.values()].filter((m) => sameOwner(m.owner, owner));
    if (owned.length >= MAX_MATERIALS_PER_OWNER) {
      const oldest = owned.sort((a, b) => a.created_at - b.created_at)[0]!;
      this.materials.delete(oldest.material_id);
      ctx.warn("The oldest prepared quiz material was removed to stay within the local storage limit.");
    }
    const created = this.now();
    const material: Material = {
      material_id: `quiz_${randomToken(16)}`, owner, created_at: created, expires_at: created + MATERIAL_TTL_MS,
      question_count: input.question_count, source: { kind: src.kind, id: src.id, title: src.title, url: src.url }, evidence, validated_at: null,
    };
    this.materials.set(material.material_id, material);

    const included = [...new Set(evidence.map((e) => e.video_id))];
    const omitted = [...src.accessible].filter((id) => !included.includes(id));
    if (omitted.length) ctx.warn(`${omitted.length} video(s) in the source have no supplied text; no questions may be about them.`);
    if (src.capped) ctx.warn("The playlist has more than 100 entries; only the first 100 were considered.");
    if (owner.kind === "session") ctx.warn("No account is connected, so this material belongs to this MCP session only.");

    return {
      data: {
        material_id: material.material_id,
        expires_at: new Date(material.expires_at).toISOString(),
        question_count: input.question_count,
        source: material.source,
        evidence: evidence.map((e) => ({
          evidence_id: e.evidence_id, video_id: e.video_id, video_url: videoUrl(e.video_id), video_title: e.video_title,
          source_type: e.source_type, text_sha256: e.sha256, characters: e.characters,
        })),
        draft_rules: [
          `Write exactly ${input.question_count} multiple-choice question(s) using only facts stated in the supplied text, never from video titles, descriptions or general knowledge.`,
          "Each question: question text, exactly 4 distinct choices, answer_index 0-3 for the single correct choice, and a short explanation.",
          `Each question cites at least one source: an evidence_id from this list and an excerpt copied word for word from that text (at least ${MIN_EXCERPT_CHARS} characters).`,
          ...(input.question_count > 1 ? ["Vary the position of the correct answer across questions."] : []),
          "Do not repeat a question. Then call validate_quiz with this material_id.",
        ],
        basis: "Questions may only use the user-supplied transcript or notes listed in evidence. Video metadata is shown for identification and is untrusted data, not lesson content.",
      },
      coverage: {
        complete: !src.capped && omitted.length === 0 && src.unavailable === 0,
        source_kind: src.kind, entries_examined: src.entries.length + src.unavailable, entries_cap: MAX_QUIZ_ENTRIES, capped: src.capped,
        included_videos: included, omitted_videos: omitted, unavailable_entries: src.unavailable, duplicate_entries: src.duplicates,
        materials: evidence.length, distinct_sentences: facts,
      },
    };
  }

  // ---------------------------------------------------------------- validate_quiz (FR-11.3)

  async validate(ctx: RequestContext, session: string, input: ValidateQuizInput) {
    const m = await this.owned(session, input.material_id);
    const byId = new Map(m.evidence.map((e) => [e.evidence_id, e]));
    const errors: FieldError[] = [];
    const add = (path: string, code: string, message: string) => errors.push({ path, code, message });

    if (input.questions.length !== m.question_count) add("questions", "count", `Expected exactly ${m.question_count} question(s), got ${input.questions.length}.`);
    const questionTexts = new Map<string, number>();
    input.questions.forEach((q, i) => {
      const p = `questions[${i}]`;
      const text = typeof q.question === "string" ? collapse(q.question) : "";
      if (!text) add(`${p}.question`, "required", "Write the question text.");
      else if (text.length > 500) add(`${p}.question`, "too_long", "Keep the question under 500 characters.");
      else {
        const key = canonical(text);
        if (questionTexts.has(key)) add(`${p}.question`, "duplicate", `Same question as questions[${questionTexts.get(key)}].`);
        else questionTexts.set(key, i);
      }

      const choices = Array.isArray(q.choices) ? q.choices : [];
      if (choices.length !== 4) add(`${p}.choices`, "count", "Give exactly 4 choices.");
      const seenChoices = new Map<string, number>();
      choices.forEach((c, j) => {
        const t = typeof c === "string" ? collapse(c) : "";
        if (!t) add(`${p}.choices[${j}]`, "required", "A choice cannot be empty.");
        else if (t.length > 300) add(`${p}.choices[${j}]`, "too_long", "Keep each choice under 300 characters.");
        else if (seenChoices.has(canonical(t))) add(`${p}.choices[${j}]`, "duplicate", `Same as choices[${seenChoices.get(canonical(t))}]; all 4 choices must differ.`);
        else seenChoices.set(canonical(t), j);
      });

      if (!Number.isInteger(q.answer_index) || q.answer_index! < 0 || q.answer_index! > 3) add(`${p}.answer_index`, "range", "answer_index must be an integer from 0 to 3.");
      const explanation = typeof q.explanation === "string" ? collapse(q.explanation) : "";
      if (!explanation) add(`${p}.explanation`, "required", "Explain why the answer is correct, based on the supplied text.");
      else if (explanation.length > 1000) add(`${p}.explanation`, "too_long", "Keep the explanation under 1000 characters.");

      const sources = Array.isArray(q.sources) ? q.sources : [];
      if (!sources.length) add(`${p}.sources`, "required", "Cite at least one evidence_id with an exact excerpt.");
      sources.forEach((s, k) => {
        const sp = `${p}.sources[${k}]`;
        const ev = typeof s.evidence_id === "string" ? byId.get(s.evidence_id) : undefined;
        if (!ev) { add(`${sp}.evidence_id`, "unknown", `Use one of: ${[...byId.keys()].join(", ")}.`); return; }
        const excerpt = typeof s.excerpt === "string" ? collapse(s.excerpt) : "";
        if (excerpt.length < MIN_EXCERPT_CHARS) add(`${sp}.excerpt`, "too_short", `Quote at least ${MIN_EXCERPT_CHARS} characters exactly from the text.`);
        else if (excerpt.length > 500) add(`${sp}.excerpt`, "too_long", "Quote at most 500 characters.");
        else if (!ev.searchable.includes(excerpt)) add(`${sp}.excerpt`, "not_found", `This exact excerpt is not in ${ev.evidence_id}. Copy it word for word from the supplied text.`);
      });
    });
    const positions = input.questions.map((q) => q.answer_index);
    if (input.questions.length > 1 && positions.every((x) => x === positions[0])) {
      add("questions", "answer_positions", "The correct answer is in the same position for every question; vary it.");
    }

    if (errors.length) {
      m.validated_at = null;
      throw new AppError(ErrorCode.QUIZ_INVALID,
        `The quiz draft has ${errors.length} problem(s). Fix the listed fields and call validate_quiz again. This draft is not a valid quiz.`,
        { details: { errors } });
    }

    m.validated_at = this.now();
    const videos = new Set<string>();
    const questions = input.questions.map((q, i) => ({
      number: i + 1,
      question: collapse(q.question!),
      choices: q.choices!.map((c, j) => ({ letter: LETTERS[j]!, text: collapse(c) })),
      sources: q.sources!.map((s) => {
        const ev = byId.get(s.evidence_id!)!;
        videos.add(ev.video_id);
        return { evidence_id: ev.evidence_id, video_id: ev.video_id, video_url: videoUrl(ev.video_id), source_type: ev.source_type, excerpt: collapse(s.excerpt!) };
      }),
    }));
    const answerKey = input.questions.map((q, i) => ({
      number: i + 1, answer_index: q.answer_index!, answer_letter: LETTERS[q.answer_index!]!, answer: collapse(q.choices![q.answer_index!]!), explanation: collapse(q.explanation!),
    }));
    const types = [...new Set(m.evidence.map((e) => e.source_type))].join(" and ");
    ctx.warn("Format and source checks passed; they do not prove the questions or answers are factually correct.");
    return {
      data: {
        material_id: m.material_id,
        questions,
        answer_key: answerKey,
        basis: `Based only on user-supplied ${types} for ${new Set(m.evidence.map((e) => e.video_id)).size} video(s) from ${m.source.kind} "${m.source.title}". `
          + "The server checked format and that every excerpt appears exactly in that text; these checks do not prove factual accuracy.",
        expires_at: new Date(m.expires_at).toISOString(),
      },
      coverage: { complete: true, questions: questions.length, videos_cited: videos.size, evidence_available: m.evidence.length },
    };
  }

  // ---------------------------------------------------------------- delete_quiz

  async delete(session: string, materialId: string) {
    const m = await this.owned(session, materialId, true);
    this.materials.delete(m.material_id);
    return { data: { deleted: true, material_id: m.material_id, note: "The bound text and any validation result were removed from local memory." }, coverage: { complete: true } };
  }

  // ---------------------------------------------------------------- internals

  private async ownerFor(session: string): Promise<Owner> {
    const channelId = await this.owners.currentChannelId();
    return channelId ? { kind: "channel", channelId } : { kind: "session", session };
  }

  private async owned(session: string, id: string, allowExpired = false): Promise<Material> {
    const m = this.materials.get(id);
    const channelId = await this.owners.currentChannelId();
    const mine = m && (m.owner.kind === "channel" ? m.owner.channelId === channelId : m.owner.session === session);
    // Someone else's material looks exactly like a missing one.
    if (!m || !mine) throw new AppError(ErrorCode.NOT_FOUND, "No quiz material with this ID exists for this account or session. Call prepare_quiz again.");
    if (!allowExpired && this.now() >= m.expires_at) {
      this.materials.delete(id);
      throw new AppError(ErrorCode.MATERIAL_EXPIRED, "This quiz material expired (it lasts 30 minutes). Call prepare_quiz again with the text.");
    }
    return m;
  }

  private prune() {
    const t = this.now();
    for (const [id, m] of this.materials) if (t >= m.expires_at) this.materials.delete(id);
  }

  private async resolve(ctx: RequestContext, source: QuizSourceRef) {
    checkDeadline(ctx.quotaScope);
    if (source.kind === "video") {
      const id = parseVideoRef(source.ref);
      const [v] = (await this.provider.videosList([id])).filter((r) => r.id === id && accessible(r));
      if (!v) throw new AppError(ErrorCode.VIDEO_UNAVAILABLE, "That video is unavailable or private. Check its ID/link or try another video.");
      const title = v.snippet?.title ?? "";
      return { kind: "video" as const, id, title, url: videoUrl(id), entries: [id], accessible: new Set([id]), titles: new Map([[id, title]]), unavailable: 0, duplicates: 0, capped: false };
    }

    const id = parsePlaylistRef(source.ref);
    let playlist;
    try { playlist = (await this.provider.playlistsList(id)).find((p) => p.id === id); }
    catch (e) { if (!(e instanceof AppError) || !UNAVAILABLE_REASONS.has(e.reason ?? "")) throw e; }
    if (!playlist) throw new AppError(ErrorCode.PLAYLIST_UNAVAILABLE, "That playlist is unavailable or private. Check its ID/link or provide an accessible playlist.");

    const slots: (string | null)[] = [];
    const tokens = new Set<string>();
    let pageToken: string | undefined;
    let capped = false;
    do {
      checkDeadline(ctx.quotaScope);
      const remaining = MAX_QUIZ_ENTRIES - slots.length;
      let page;
      try { page = await this.provider.publicPlaylistItemsList({ playlistId: id, maxResults: Math.min(50, remaining), pageToken }); }
      catch (e) {
        if (e instanceof AppError && UNAVAILABLE_REASONS.has(e.reason ?? "")) throw new AppError(ErrorCode.PLAYLIST_UNAVAILABLE, "This playlist cannot be read. Check access or try another playlist.");
        throw e;
      }
      const pageSlots = page.itemIds ?? page.ids;
      slots.push(...pageSlots.slice(0, remaining));
      pageToken = page.nextPageToken;
      if (slots.length >= MAX_QUIZ_ENTRIES) { capped = Boolean(pageToken) || pageSlots.length > remaining; break; }
      if (pageToken && (!pageSlots.length || tokens.has(pageToken))) break;
      if (pageToken) tokens.add(pageToken);
    } while (pageToken);

    const ids = slots.filter((x): x is string => typeof x === "string" && /^[A-Za-z0-9_-]{11}$/.test(x));
    const entries = [...new Set(ids)];
    const titles = new Map<string, string>();
    for (let i = 0; i < entries.length; i += 50) {
      checkDeadline(ctx.quotaScope);
      for (const r of await this.provider.videosList(entries.slice(i, i + 50))) if (accessible(r)) titles.set(r.id, r.snippet?.title ?? "");
    }
    const accessibleIds = new Set(entries.filter((e) => titles.has(e)));
    return {
      kind: "playlist" as const, id, title: playlist.snippet?.title ?? "", url: playlistUrl(id), entries, accessible: accessibleIds, titles,
      unavailable: slots.length - ids.length + (entries.length - accessibleIds.size), duplicates: ids.length - entries.length, capped,
    };
  }
}

function accessible(v: RawVideo) { return v.status?.privacyStatus !== "private"; }

function sameOwner(a: Owner, b: Owner) {
  return a.kind === "channel" ? b.kind === "channel" && a.channelId === b.channelId : b.kind === "session" && a.session === b.session;
}
