import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { resolve } from "node:path";
import { loadEnv } from "../src/config/env.js";
import { PythonScoringClient } from "../src/worker/scoringClient.js";
import { PlaylistService, type ProposeInput } from "../src/services/playlists.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { FixturePlaylistWriter } from "../src/providers/playlistWriter.js";
import { RequestContext } from "../src/core/context.js";
import { noBrowser } from "../src/auth/browser.js";
import type { RawVideo } from "../src/providers/types.js";
import { ProposePlaylistInput } from "../src/mcp/tools/accountAndPlaylists.js";

const worker = new PythonScoringClient(resolve(loadEnv().PYTHON_BIN), resolve("worker/scorer.py"), 10000);
beforeAll(() => worker.start(), 15000);
afterAll(() => worker.stop());
afterEach(() => vi.restoreAllMocks());
const ids = ["vid00000002", "vid00000001"];
const makeVideos = (): RawVideo[] => [
  { id: ids[0]!, snippet: { title: "alpha bridge", liveBroadcastContent: "none", defaultLanguage: "en" }, contentDetails: { duration: "PT1M" }, status: { privacyStatus: "public" } },
  { id: ids[1]!, snippet: { title: "bridge omega", liveBroadcastContent: "none", defaultLanguage: "en" }, contentDetails: { duration: "PT1M" }, status: { privacyStatus: "public" } },
];
const input = { topic: "alpha omega", topic_path: { topic_a: "alpha", topic_b: "omega", video_ids: ids }, language: "en", total_duration_seconds: 120, max_video_duration_seconds: 60, min_total_duration_seconds: 0, max_items: 10, privacy: "private" as const };
function setup(videos = makeVideos()) {
  const provider = new FixtureProvider({ videos }); const writer = new FixturePlaylistWriter();
  const service = new PlaylistService({ publicData: provider, scorer: worker, access: { requireAccount: async () => ({ channelId: "UCowner", channelTitle: "Owner", mode: "curate" }) }, writer,
    quota: { reserve: async () => {} }, web: { ensureStarted: async () => "http://127.0.0.1:9999" }, openBrowser: noBrowser, searchPages: 4 });
  return { provider, writer, service, videos };
}
async function proposal(s: ReturnType<typeof setup>, changes: Partial<typeof input> = {}) {
  const ctx = new RequestContext();
  return (await ctx.run(() => s.service.propose(ctx, { ...input, ...changes } as ProposeInput))).data.proposal;
}
async function approve(s: ReturnType<typeof setup>, p: { proposal_id: string; revision: number }) {
  const confirmation = await s.service.requestConfirmation(p);
  const token = confirmation.data.approval_page_url.split("/").pop()!;
  const page = await s.service.approvalPage(token);
  expect((await s.service.decide(token, page.csrf!, "approve")).ok).toBe(true);
}
async function create(s: ReturnType<typeof setup>, p: { proposal_id: string; revision: number }, key = "save-topic-path") {
  const ctx = new RequestContext();
  return ctx.run(() => s.service.create(ctx, { ...p, idempotency_key: key }));
}

describe("FR-10 exact-path saving through FR-5", () => {
  it("accepts only a unique bounded endpoint-labelled topic_path in the proposal schema", () => {
    expect(ProposePlaylistInput.safeParse(input).success).toBe(true);
    for (const topic_path of [{ ...input.topic_path, video_ids: [ids[0], ids[0]] }, { ...input.topic_path, topic_b: "ALPHA!" }, { ...input.topic_path, extra: true }, { ...input.topic_path, video_ids: [] }]) {
      expect(ProposePlaylistInput.safeParse({ ...input, topic_path }).success).toBe(false);
    }
  });
  it("preserves exact order in preview and creation and performs no search or write before approval", async () => {
    const s = setup(); const search = vi.spyOn(s.provider, "searchVideos");
    const p = await proposal(s);
    expect(p.items.map(v => v.video_id)).toEqual(ids);
    expect(p.constraints.topic_path).toEqual(input.topic_path);
    expect(s.writer.writes).toBe(0);
    expect(search).not.toHaveBeenCalled();
    await expect(create(s, p)).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    expect(s.writer.writes).toBe(0);
    await approve(s, p);
    const result = await create(s, p);
    expect(result.data.operation.state).toBe("completed");
    expect([...s.writer.playlists.values()][0]!.items).toEqual(ids);
  });
  it.each([{ total_duration_seconds: 100 }, { max_video_duration_seconds: 59 }, { max_items: 1 }, { language: "fr" }, { min_total_duration_seconds: 121, total_duration_seconds: 180 }])("rejects the entire path when constraints do not fit %j", async changes => {
    const s = setup();
    await expect(proposal(s, changes)).rejects.toMatchObject({ code: "NO_FEASIBLE_PLAYLIST" });
    expect(s.writer.writes).toBe(0);
  });
  it("rejects broken links and inaccessible IDs instead of silently cutting a bridge", async () => {
    const videos = makeVideos(); videos[1]!.snippet!.title = "omega unrelated";
    const s = setup(videos);
    await expect(proposal(s)).rejects.toMatchObject({ code: "NO_FEASIBLE_PLAYLIST" });
    expect(s.writer.writes).toBe(0);
    const other = setup();
    await expect(proposal(other, { topic_path: { ...input.topic_path, video_ids: [ids[0]!, "missingAAAA"] } })).rejects.toMatchObject({ code: "NO_FEASIBLE_PLAYLIST" });
  });
  it("rejects material link changes after approval before any write", async () => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    s.videos[1]!.snippet!.title = "omega unrelated";
    await expect(create(s, p)).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
    expect(s.writer.writes).toBe(0);
  });
  it("requires the complete approved path to remain eligible during partial recovery", async () => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    s.writer.faults = { itemInsert: 2, kind: "fail" };
    const operation = (await create(s, p)).data.operation;
    expect(operation.state).toBe("partial");
    s.videos[1]!.status!.privacyStatus = "private";
    const ctx = new RequestContext();
    await expect(ctx.run(() => s.service.proposeResume(ctx, { operation_id: operation.operation_id }))).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
    expect([...s.writer.playlists.values()][0]!.items).toEqual([ids[0]]);
  });
  it("rechecks already-added path steps before resuming missing ones", async () => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    s.writer.faults = { itemInsert: 2, kind: "fail" };
    const operation = (await create(s, p)).data.operation;
    const ctx = new RequestContext();
    const resume = await ctx.run(() => s.service.proposeResume(ctx, { operation_id: operation.operation_id }));
    if (!("proposal" in resume.data)) throw new Error("Expected recovery proposal");
    await approve(s, resume.data.proposal!);
    s.videos[0]!.contentDetails!.duration = "PT2M";
    const writes = s.writer.writes;
    const next = new RequestContext();
    await expect(next.run(() => s.service.resume(next, { operation_id: operation.operation_id, proposal_id: resume.data.proposal!.proposal_id, revision: resume.data.proposal!.revision, resume_key: "path-recovery" }))).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
    expect(s.writer.writes).toBe(writes);
  });
  it("requires a new approval when positive links change their supporting terms", async () => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    s.videos[0]!.snippet!.title = "alpha spline";
    s.videos[1]!.snippet!.title = "spline omega";
    await expect(create(s, p)).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
    expect(s.writer.writes).toBe(0);
  });
  it("builds an exact recovery preview from the accepted fresh full-path metadata", async () => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    s.writer.faults = { itemInsert: 2, kind: "fail" };
    const operation = (await create(s, p)).data.operation;
    const originalRead = s.provider.videosList.bind(s.provider);
    const read = vi.spyOn(s.provider, "videosList").mockImplementation(async videoIds => videoIds.length === 1 ? [] : originalRead(videoIds));
    const ctx = new RequestContext();
    const r = await ctx.run(() => s.service.proposeResume(ctx, { operation_id: operation.operation_id }));
    expect(r.data.proposal!.items.map(item => item.video_id)).toEqual([ids[1]]);
    expect(read.mock.calls.map(([batch]) => batch.length)).toEqual([2]);
  });
  it.each(["missing", "reordered", "extra"])("blocks exact recovery without writes when present path items are %s", async change => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    s.writer.faults = { itemInsert: 2, kind: "fail" };
    const operation = (await create(s, p)).data.operation;
    const ctx = new RequestContext();
    const r = await ctx.run(() => s.service.proposeResume(ctx, { operation_id: operation.operation_id }));
    await approve(s, r.data.proposal!);
    const pl = [...s.writer.playlists.values()][0]!;
    pl.items = change === "missing" ? [] : change === "extra" ? [ids[0]!, "foreignAAAA"] : [ids[1]!, ids[0]!];
    const writes = s.writer.writes;
    const next = new RequestContext();
    await expect(next.run(() => s.service.resume(next, { operation_id: operation.operation_id, proposal_id: r.data.proposal!.proposal_id, revision: r.data.proposal!.revision, resume_key: "changed-membership" }))).rejects.toMatchObject({ code: "APPROVAL_CHANGED" });
    expect(s.writer.writes).toBe(writes);
  });

  it("does not report an exact path complete when verification finds extra unapproved items", async () => {
    const s = setup(); const p = await proposal(s); await approve(s, p);
    const read = s.writer.listPlaylistItems.bind(s.writer);
    vi.spyOn(s.writer, "listPlaylistItems").mockImplementation(async pl => [...await read(pl), "foreignAAAA"]);
    const r = await create(s, p);
    expect(r.data.operation.state).not.toBe("completed");
    expect(r.data.operation.verified).toBe(false);
  });

});
