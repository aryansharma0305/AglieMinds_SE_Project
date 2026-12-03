import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AccountAccess, ConnectedAccount } from "../src/auth/authService.js";
import { noBrowser } from "../src/auth/browser.js";
import { RequestContext } from "../src/core/context.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { FixturePlaylistWriter, YouTubePlaylistWriter } from "../src/providers/playlistWriter.js";
import type { RawVideo } from "../src/providers/types.js";
import type { QuotaGate } from "../src/quota/quotaGate.js";
import { PROPOSAL_TTL_MS, PlaylistService, type ProposeInput } from "../src/services/playlists.js";
import type { RankScore, Scorer } from "../src/worker/scoringClient.js";

const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
/** Deterministic stand-in for the Python TF-IDF worker: share of query words found in the document. */
const fakeScorer: Scorer = {
  version: { preprocess: "test", scoring: "overlap", sklearn: "none" },
  ready: () => true,
  keywords: async (t) => [...words(t)].slice(0, 5),
  rank: async (q, docs): Promise<RankScore[]> => {
    const qw = words(q);
    return docs.map((d) => {
      const terms = [...words(d.text)].filter((w) => qw.has(w)).sort();
      return { id: d.id, score: qw.size ? Math.round((terms.length / qw.size) * 1e6) / 1e6 : 0, terms };
    });
  },
};

const ME: ConnectedAccount = { channelId: "UCaryanlearnerxxxxxxxxxx", channelTitle: "Aryan Learns", mode: "curate" };

function setup(opts: { quota?: QuotaGate; region?: string; videos?: (vs: RawVideo[]) => RawVideo[] } = {}) {
  const data = JSON.parse(readFileSync("fixtures/youtube.json", "utf8"));
  if (opts.videos) data.videos = opts.videos(data.videos);
  const provider = new FixtureProvider(data);
  const writer = new FixturePlaylistWriter();
  let account: ConnectedAccount | null = ME;
  const access: AccountAccess = {
    requireAccount: async (mode) => {
      if (!account) throw new AppError(ErrorCode.AUTH_REQUIRED, "not connected");
      if (mode === "curate" && account.mode !== "curate") throw new AppError(ErrorCode.SCOPE_REQUIRED, "scope");
      return account;
    },
  };
  let t = Date.parse("2026-11-29T10:00:00Z");
  const svc = new PlaylistService({
    publicData: provider, scorer: fakeScorer, access, writer, quota: opts.quota ?? { reserve: async () => {} },
    web: { ensureStarted: async () => "http://127.0.0.1:9999" }, openBrowser: noBrowser, searchPages: 4, region: opts.region, now: () => t,
  });
  return {
    svc, writer, data, ctx: () => new RequestContext(),
    setAccount: (a: ConnectedAccount | null) => { account = a; },
    advance: (ms: number) => { t += ms; },
  };
}

const PYTHON: ProposeInput = { topic: "python programming", total_duration_seconds: 3600, max_video_duration_seconds: 1200, language: "en", min_total_duration_seconds: 0, max_items: 25, privacy: "private" };

type S = ReturnType<typeof setup>;
async function propose(s: S, input: Partial<ProposeInput> = {}) {
  return (await s.svc.propose(s.ctx(), { ...PYTHON, ...input })).data.proposal;
}
/** The user's side: open the page, then press a button. */
async function userDecides(s: S, proposalId: string, revision: number, action: "approve" | "cancel" = "approve") {
  const r = await s.svc.requestConfirmation({ proposal_id: proposalId, revision });
  const token = r.data.approval_page_url.split("/").pop()!;
  const page = await s.svc.approvalPage(token);
  return { token, decision: await s.svc.decide(token, page.csrf!, action) };
}
const errorCode = (p: Promise<unknown>) => p.then(() => "ok", (e: AppError) => e.code);

it.each(["expiry", "disconnect", "account change"])("blocks writes when %s occurs during the quota check", async (kind) => {
  let duringQuota = async () => {};
  const s = setup({ quota: { reserve: async () => duringQuota() } });
  const p = await propose(s);
  await userDecides(s, p.proposal_id, 1);
  duringQuota = async () => {
    if (kind === "expiry") s.advance(PROPOSAL_TTL_MS);
    else if (kind === "disconnect") { s.setAccount(null); await s.svc.forgetAccount(ME.channelId); }
    else s.setAccount({ ...ME, channelId: "other-account" });
  };
  await s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "review-write-guard" }).catch(() => undefined);
  expect(s.writer.writes).toBe(0);
});

it("stops remaining items when disconnect occurs after the first item write", async () => {
  const s = setup();
  const p = await propose(s);
  await userDecides(s, p.proposal_id, 1);
  const insert = s.writer.insertPlaylistItem.bind(s.writer);
  s.writer.insertPlaylistItem = async (...args) => {
    const result = await insert(...args);
    s.setAccount(null); await s.svc.forgetAccount(ME.channelId);
    return result;
  };
  await s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "review-item-guard" });
  expect(s.writer.writes).toBe(2);
});

it("checks the write guard after async token retrieval before dispatching the request", async () => {
  let valid = true;
  let requests = 0;
  const writer = new YouTubePlaylistWriter({
    accessToken: async () => { valid = false; return "test-token"; },
    refreshAfterRejection: async () => "unused-token",
  }, async () => { requests++; return Response.json({ id: "must-not-create" }); });
  await expect(writer.insertPlaylist({ title: "test", description: "", privacyStatus: "private" }, () => {
    if (!valid) throw new AppError(ErrorCode.APPROVAL_REQUIRED, "invalidated");
  })).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
  expect(requests).toBe(0);
});

describe("FR-5.1 to 5.5 proposals", () => {
  it.each([3600, 7200])("fits every limit at T=%i, keeps only eligible videos and orders by similarity (AT-05)", async (total) => {
    const s = setup();
    const out = await s.svc.propose(s.ctx(), { ...PYTHON, total_duration_seconds: total });
    const p = out.data.proposal;
    expect(p.items.length).toBeGreaterThan(0);
    expect(p.total_duration_seconds).toBeLessThanOrEqual(total);
    expect(p.items.every((i) => i.duration_seconds > 0 && i.duration_seconds <= 1200)).toBe(true);
    const ids = p.items.map((i) => i.video_id);
    // vid017 unknown language, vid018 live, vid019 too long, vid022 Spanish, vid023 unknown duration, vid020 private.
    for (const bad of ["vid017AAAAA", "vid018AAAAA", "vid019AAAAA", "vid020AAAAA", "vid022AAAAA", "vid023AAAAA"]) expect(ids).not.toContain(bad);
    expect(out.coverage.excluded).toMatchObject({ unknown_language: 1, live_or_upcoming: 1, language_mismatch: 1, unknown_duration: 1 });
    // vid019 (95 min) plus any other matching video over the 20 min limit, e.g. vid006 (21 min).
    expect(out.coverage.excluded.too_long).toBeGreaterThanOrEqual(1);
    for (let i = 1; i < p.items.length; i++) {
      const [a, b] = [p.items[i - 1]!, p.items[i]!];
      expect(a.score > b.score || (a.score === b.score && a.video_id < b.video_id)).toBe(true);
    }
    expect(p).toMatchObject({ privacy: "private", revision: 1, kind: "create", remaining_seconds: total - p.total_duration_seconds });
    expect(s.writer.writes).toBe(0);
  });

  it("is repeatable for identical inputs", async () => {
    const s = setup();
    const a = await propose(s);
    const b = await propose(s);
    expect(b.items).toEqual(a.items);
  });

  it("generates a valid title and description and flags non-private visibility", async () => {
    const s = setup();
    const ctx = s.ctx();
    const p = (await s.svc.propose(ctx, { ...PYTHON, topic: `python ${"<b>".repeat(200)}`, privacy: "unlisted" })).data.proposal;
    expect([...p.title].length).toBeLessThanOrEqual(100);
    expect(p.title).not.toMatch(/[<>]/);
    expect(Buffer.byteLength(p.description)).toBeLessThanOrEqual(5000);
    expect(p.description).not.toMatch(/[<>]/);
    expect(ctx.warnings.join(" ")).toMatch(/unlisted/);
  });

  it("returns NO_FEASIBLE_PLAYLIST without saving or writing, never relaxing limits (AT-06)", async () => {
    const s = setup();
    expect(await errorCode(s.svc.propose(s.ctx(), { ...PYTHON, max_video_duration_seconds: 60 }))).toBe("NO_FEASIBLE_PLAYLIST");
    expect(await errorCode(s.svc.propose(s.ctx(), { ...PYTHON, total_duration_seconds: 7000, min_total_duration_seconds: 7000 }))).toBe("NO_FEASIBLE_PLAYLIST");
    expect(await errorCode(s.svc.propose(s.ctx(), { ...PYTHON, language: "fr" }))).toBe("NO_FEASIBLE_PLAYLIST");
    expect(s.writer.writes).toBe(0);
  });

  it("excludes region-restricted videos when the region cannot be verified", async () => {
    const restrict = (vs: RawVideo[]) => vs.map((v) => v.id === "vid001AAAAA" ? { ...v, contentDetails: { ...v.contentDetails, regionRestriction: { blocked: ["IN"] } } } : v);
    const unknownRegion = setup({ videos: restrict });
    expect((await propose(unknownRegion)).items.map((i) => i.video_id)).not.toContain("vid001AAAAA");
    const blocked = setup({ videos: restrict, region: "IN" });
    expect((await propose(blocked)).items.map((i) => i.video_id)).not.toContain("vid001AAAAA");
    const allowed = setup({ videos: restrict, region: "US" });
    expect((await propose(allowed)).items.map((i) => i.video_id)).toContain("vid001AAAAA");
  });
});

describe("FR-5.7 to 5.11 approval and creation", () => {
  it("creates exactly the approved playlist and verifies it (AT-09)", async () => {
    const s = setup();
    const p = await propose(s);
    expect((await userDecides(s, p.proposal_id, 1)).decision.ok).toBe(true);
    const ctx = s.ctx();
    const op = (await s.svc.create(ctx, { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" })).data.operation;
    expect(op).toMatchObject({ state: "completed", verified: true, privacy: "private", approved_count: p.items.length, added_count: p.items.length, missing_video_ids: [] });
    const created = s.writer.playlists.get(op.playlist_id!)!;
    expect(created.items).toEqual(p.items.map((i) => i.video_id));
    expect(created).toMatchObject({ title: p.title, description: p.description, privacyStatus: "private" });
    expect(s.writer.writes).toBe(1 + p.items.length);
  });

  it.each([
    ["no approval requested", async (s: S, id: string) => { void s; void id; }, "APPROVAL_REQUIRED"],
    ["page opened but not approved", async (s: S, id: string) => { const r = await s.svc.requestConfirmation({ proposal_id: id, revision: 1 }); await s.svc.approvalPage(r.data.approval_page_url.split("/").pop()!); }, "APPROVAL_REQUIRED"],
    ["user cancelled", async (s: S, id: string) => { await userDecides(s, id, 1, "cancel"); }, "APPROVAL_REQUIRED"],
    ["forged CSRF token", async (s: S, id: string) => {
      const r = await s.svc.requestConfirmation({ proposal_id: id, revision: 1 });
      const token = r.data.approval_page_url.split("/").pop()!;
      await s.svc.approvalPage(token);
      expect((await s.svc.decide(token, "forged-token-value-forged-token-value-1234", "approve")).ok).toBe(false);
    }, "APPROVAL_REQUIRED"],
    ["approval expired", async (s: S, id: string) => { await userDecides(s, id, 1); s.advance(PROPOSAL_TTL_MS); }, "PROPOSAL_EXPIRED"],
    ["different connected account", async (s: S, id: string) => { await userDecides(s, id, 1); s.setAccount({ ...ME, channelId: "UCsomeoneelsexxxxxxxxxxx" }); }, "NOT_FOUND"],
    ["read-only access", async (s: S, id: string) => { await userDecides(s, id, 1); s.setAccount({ ...ME, mode: "read" }); }, "SCOPE_REQUIRED"],
    ["disconnected", async (s: S, id: string) => { await userDecides(s, id, 1); await s.svc.forgetAccount(ME.channelId); }, "NOT_FOUND"],
  ])("writes nothing when %s (NFR-SAF-01, AT-07)", async (_name, arrange, code) => {
    const s = setup();
    const p = await propose(s);
    await arrange(s, p.proposal_id);
    expect(await errorCode(s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" }))).toBe(code);
    expect(s.writer.writes).toBe(0);
  });

  it("writes nothing when the preview changed after approval", async () => {
    const s = setup();
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    // Tamper with the stored proposal: the approval fingerprint no longer matches.
    const read = s.svc.store.getProposal.bind(s.svc.store);
    s.svc.store.getProposal = async (...args) => {
      const stored = await read(...args);
      return stored && { ...stored, fingerprint: "0".repeat(64) };
    };
    expect(await errorCode(s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" }))).toBe("APPROVAL_CHANGED");
    expect(s.writer.writes).toBe(0);
  });

  it("re-checks videos before writing; a changed duration blocks creation (FR-5.9)", async () => {
    const s = setup();
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    const v = s.data.videos.find((x: RawVideo) => x.id === p.items[0]!.video_id);
    v.contentDetails.duration = "PT2H";
    expect(await errorCode(s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" }))).toBe("APPROVAL_CHANGED");
    expect(s.writer.writes).toBe(0);
  });

  it("blocks before any API write when quota is short (AT-08)", async () => {
    const s = setup({ quota: { reserve: async () => { throw new AppError(ErrorCode.QUOTA_EXCEEDED, "Quota is used up."); } } });
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    expect(await errorCode(s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" }))).toBe("QUOTA_EXCEEDED");
    expect(s.writer.writes).toBe(0);
  });

  it("an approval works once, and a repeated key returns the same operation", async () => {
    const s = setup();
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    const first = (await s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" })).data.operation;
    const writes = s.writer.writes;
    const again = (await s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" })).data.operation;
    expect(again.operation_id).toBe(first.operation_id);
    expect(await errorCode(s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-2" }))).toBe("APPROVAL_REQUIRED");
    const other = await propose(s, { topic: "neural networks gradient" });
    expect(await errorCode(s.svc.create(s.ctx(), { proposal_id: other.proposal_id, revision: 1, idempotency_key: "create-key-1" }))).toBe("IDEMPOTENCY_CONFLICT");
    expect(s.writer.writes).toBe(writes);
    expect(s.writer.playlists.size).toBe(1);
  });

  it("concurrent identical requests create one playlist (NFR-REL-01)", async () => {
    const s = setup();
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    const args = { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" };
    const results = await Promise.all([s.svc.create(s.ctx(), args), s.svc.create(s.ctx(), args), s.svc.create(s.ctx(), args)]);
    expect(new Set(results.map((r) => r.data.operation.operation_id)).size).toBe(1);
    expect(s.writer.playlists.size).toBe(1);
  });

  it("an approval cannot be decided twice", async () => {
    const s = setup();
    const p = await propose(s);
    const { token } = await userDecides(s, p.proposal_id, 1);
    const page = await s.svc.approvalPage(token);
    expect(page.state).toBe("approved");
    expect(page.csrf).toBeUndefined();
  });
});

describe("FR-5.11 partial writes and recovery (AT-14)", () => {
  async function partial(kind: "fail" | "uncertain", at: number) {
    const s = setup();
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    s.writer.faults = { itemInsert: at, kind };
    const op = (await s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" })).data.operation;
    s.writer.faults = {};
    return { s, p, op };
  }

  it("reports a clean failure part way as partial, then resumes only the missing items", async () => {
    const { s, p, op } = await partial("fail", 3);
    expect(op).toMatchObject({ state: "partial", verified: false, added_count: 2 });
    expect(op.missing_video_ids).toEqual(p.items.slice(2).map((i) => i.video_id));
    const preview = (await s.svc.proposeResume(s.ctx(), { operation_id: op.operation_id })).data;
    const rp = preview.proposal!;
    expect(rp).toMatchObject({ kind: "resume", revision: 2, proposal_id: p.proposal_id });
    expect(rp.items.map((i) => i.video_id)).toEqual(op.missing_video_ids);
    // Resume needs its own approval.
    expect(await errorCode(s.svc.resume(s.ctx(), { operation_id: op.operation_id, proposal_id: p.proposal_id, revision: 2, resume_key: "resume-key-1" }))).toBe("APPROVAL_REQUIRED");
    await userDecides(s, p.proposal_id, 2);
    const done = (await s.svc.resume(s.ctx(), { operation_id: op.operation_id, proposal_id: p.proposal_id, revision: 2, resume_key: "resume-key-1" })).data.operation;
    expect(done).toMatchObject({ state: "completed", verified: true });
    expect(s.writer.playlists.get(op.playlist_id!)!.items).toEqual(p.items.map((i) => i.video_id));
    // The same resume key does not write again.
    const writes = s.writer.writes;
    await s.svc.resume(s.ctx(), { operation_id: op.operation_id, proposal_id: p.proposal_id, revision: 2, resume_key: "resume-key-1" });
    expect(s.writer.writes).toBe(writes);
  });

  it("an uncertain write is reconciled from YouTube so nothing is added twice", async () => {
    const { s, p, op } = await partial("uncertain", 2);
    expect(op.state).toBe("uncertain");
    const status = (await s.svc.status(op.operation_id)).data.operation;
    expect(status.next_step).toMatch(/re-reads/);
    const rp = (await s.svc.proposeResume(s.ctx(), { operation_id: op.operation_id })).data.proposal!;
    // Item 2 actually landed, so only items 3.. are proposed.
    expect(rp.items.map((i) => i.video_id)).toEqual(p.items.slice(2).map((i) => i.video_id));
    await userDecides(s, p.proposal_id, 2);
    await s.svc.resume(s.ctx(), { operation_id: op.operation_id, proposal_id: p.proposal_id, revision: 2, resume_key: "resume-key-1" });
    const items = s.writer.playlists.get(op.playlist_id!)!.items;
    expect(items).toEqual(p.items.map((i) => i.video_id));
    expect(new Set(items).size).toBe(items.length);
  });

  it("a playlist-level failure writes nothing and reports the operation as failed", async () => {
    const s = setup();
    const p = await propose(s);
    await userDecides(s, p.proposal_id, 1);
    s.writer.faults = { playlistInsert: "fail" };
    const err = await s.svc.create(s.ctx(), { proposal_id: p.proposal_id, revision: 1, idempotency_key: "create-key-1" }).catch((e) => e);
    expect(err.message).toMatch(/No playlist was created \(operation op_/);
    const opId = /operation (op_[A-Za-z0-9_-]+)/.exec(err.message)![1]!;
    expect((await s.svc.status(opId)).data.operation).toMatchObject({ state: "failed", playlist_id: null });
    expect(s.writer.writes).toBe(0);
  });

  it("operations are private to their account", async () => {
    const { s, op } = await partial("fail", 2);
    s.setAccount({ ...ME, channelId: "UCsomeoneelsexxxxxxxxxxx" });
    expect(await errorCode(s.svc.status(op.operation_id))).toBe("NOT_FOUND");
    expect(await errorCode(s.svc.proposeResume(s.ctx(), { operation_id: op.operation_id }))).toBe("NOT_FOUND");
  });
});
