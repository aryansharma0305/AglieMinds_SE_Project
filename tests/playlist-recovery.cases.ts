import { afterEach, describe, expect, it } from "vitest";
import type { ConnectedAccount } from "../src/auth/authService.js";
import { noBrowser } from "../src/auth/browser.js";
import { RequestContext } from "../src/core/context.js";
import { AppError, ErrorCode } from "../src/core/errors.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { FixturePlaylistWriter } from "../src/providers/playlistWriter.js";
import type { PlaylistWriter } from "../src/providers/types.js";
import { OPERATION_LEASE_MS, PROPOSAL_TTL_MS, PlaylistService } from "../src/services/playlists.js";
import type { PlaylistStore } from "../src/services/playlistStore.js";
import type { Scorer } from "../src/worker/scoringClient.js";

/** One database. Every open() is what a newly started server would see. */
export interface Database { open(): PlaylistStore; close(): Promise<void> }

const scorer: Scorer = {
  version: { preprocess: "test", scoring: "constant", sklearn: "none" }, ready: () => true, keywords: async () => [],
  rank: async (_q, docs) => docs.map((d) => ({ id: d.id, score: 0.5, terms: ["python"] })),
};
const ITEMS = 3;

/** The outside world: one YouTube account, one clock, one database and any number of server processes. */
class World {
  readonly me: ConnectedAccount;
  readonly other: ConnectedAccount;
  readonly youtube = new FixturePlaylistWriter();
  now = Date.now(); // Real time: MongoDB's TTL index deletes records whose date has passed.
  private armed: string | null = null;
  private crashed = () => {};
  private revive = () => {};

  constructor(private db: Database, id: string) {
    this.me = { channelId: `UCme-${id}`, channelTitle: "Me", mode: "curate" };
    this.other = { channelId: `UCother-${id}`, channelTitle: "Other", mode: "curate" };
  }

  /** The next server that reaches `point` stops there for good, as if its process was killed. */
  crashAt(point: string) {
    this.armed = point;
    return new Promise<void>((resolve) => { this.crashed = resolve; });
  }
  /** Lets the stopped server continue: it was only frozen (for example a suspended laptop). */
  unfreeze() { this.revive(); }
  private async reach(point: string) {
    if (this.armed !== point) return;
    this.armed = null;
    this.crashed();
    await new Promise<void>((resolve) => { this.revive = resolve; });
  }

  server(account: ConnectedAccount = this.me) {
    const store = this.db.open();
    const insert = store.insertOperation.bind(store);
    store.insertOperation = async (op) => { const ok = await insert(op); await this.reach("key claimed"); return ok; };
    const consume = store.consumeApproval.bind(store);
    store.consumeApproval = async (a, now) => { const ok = await consume(a, now); await this.reach("approval used"); return ok; };
    const update = store.updateOperation.bind(store);
    store.updateOperation = async (op) => {
      const ok = await update(op);
      if (op.state === "in_progress" && op.playlist_id && !op.pending_write) await this.reach(`saved ${op.added_video_ids.length}`);
      return ok;
    };
    let items = 0;
    const youtube = this.youtube;
    const writer: PlaylistWriter = {
      name: "recovery-test",
      insertPlaylist: async (p, guard) => {
        await this.reach("before 0");
        const r = await youtube.insertPlaylist(p, guard);
        await this.reach("after 0");
        return r;
      },
      insertPlaylistItem: async (p, guard) => {
        const n = ++items;
        await this.reach(`before ${n}`);
        const r = await youtube.insertPlaylistItem(p, guard);
        await this.reach(`after ${n}`);
        return r;
      },
      getPlaylist: (id) => youtube.getPlaylist(id),
      listPlaylistItems: (id) => youtube.listPlaylistItems(id),
    };
    const svc = new PlaylistService({
      publicData: new FixtureProvider("fixtures/youtube.json"), scorer, writer, store, quota: { reserve: async () => {} },
      access: { requireAccount: async () => account }, web: { ensureStarted: async () => "http://127.0.0.1:9999" }, openBrowser: noBrowser, searchPages: 1, now: () => this.now,
    });
    const call = <T>(action: (ctx: RequestContext) => Promise<T>) => { const ctx = new RequestContext(); return ctx.run(() => action(ctx)); };
    return {
      svc, store,
      propose: async () => (await call((ctx) => svc.propose(ctx, {
        topic: "python programming", total_duration_seconds: 7200, max_video_duration_seconds: 1200, language: "en", min_total_duration_seconds: 0, max_items: ITEMS, privacy: "private" }))).data.proposal,
      approvalToken: async (id: string, revision = 1) => (await svc.requestConfirmation({ proposal_id: id, revision })).data.approval_page_url.split("/").pop()!,
      create: async (id: string, key = "creation-key") => (await call((ctx) => svc.create(ctx, { proposal_id: id, revision: 1, idempotency_key: key }))).data.operation,
      proposeResume: async (operationId: string) => (await call((ctx) => svc.proposeResume(ctx, { operation_id: operationId }))).data,
      resume: async (operationId: string, id: string, revision: number, key = "resume-key") =>
        (await call((ctx) => svc.resume(ctx, { operation_id: operationId, proposal_id: id, revision, resume_key: key }))).data.operation,
      status: async (operationId: string) => (await svc.status(operationId)).data.operation,
    };
  }
}
type TestServer = ReturnType<World["server"]>;

async function approve(s: TestServer, id: string, revision = 1) {
  const token = await s.approvalToken(id, revision);
  const page = await s.svc.approvalPage(token);
  expect(await s.svc.decide(token, page.csrf!, "approve")).toMatchObject({ ok: true });
  return token;
}
const code = (p: Promise<unknown>) => p.then(() => "ok", (e: AppError) => e.code);

/** The same cases run against memory (npm test) and real MongoDB (npm run test:quota:integration). */
export function playlistRecoveryCases(openDatabase: () => Database) {
  let db: Database | undefined;
  let count = 0;
  const world = () => { db = openDatabase(); return new World(db, `${Date.now()}-${process.pid}-${++count}`); };
  afterEach(async () => { await db?.close(); db = undefined; });

  describe("restart at each write boundary (NFR-REL-01)", () => {
    const items = Array.from({ length: ITEMS }, (_, i) => i + 1);
    it.each([
      // [where the server dies, state after restart, playlists on YouTube, items on YouTube]
      ["key claimed", "failed", 0, 0],
      ["approval used", "failed", 0, 0],
      ["before 0", "uncertain", 0, 0],
      ["after 0", "uncertain", 1, 0],
      ["saved 0", "partial", 1, 0],
      ...items.flatMap((n) => [
        [`before ${n}`, "uncertain", 1, n - 1],
        [`after ${n}`, "uncertain", 1, n],
        [`saved ${n}`, n === ITEMS ? "uncertain" : "partial", 1, n],
      ] as [string, string, number, number][]),
    ] as [string, string, number, number][])("%s -> %s, and the same key never writes again", async (point, state, playlists, added) => {
      const w = world();
      const first = w.server();
      const p = await first.propose();
      expect(p.items).toHaveLength(ITEMS);
      await approve(first, p.proposal_id);
      const crashed = w.crashAt(point);
      void first.create(p.proposal_id).catch(() => undefined);
      await crashed;
      const onYouTube = () => ({ playlists: w.youtube.playlists.size, items: [...w.youtube.playlists.values()][0]?.items.length ?? 0 });
      expect(onYouTube()).toEqual({ playlists, items: added });
      const writes = w.youtube.writes;

      // Another server starts at once. The old one could still be alive, so nothing is concluded yet.
      expect((await w.server().create(p.proposal_id)).state).toBe("in_progress");

      // The saved outcome is explicit, also after the preview and approval have expired.
      w.now += PROPOSAL_TTL_MS + OPERATION_LEASE_MS;
      const next = w.server();
      const op = await next.create(p.proposal_id);
      expect(op).toMatchObject({ state, verified: false });
      expect((await next.status(op.operation_id)).state).toBe(state);
      expect(w.youtube.writes).toBe(writes);

      if (!op.playlist_id) {
        // The playlist is unknown, so there is nothing that could safely be continued.
        expect(await code(next.proposeResume(op.operation_id))).toBe("OPERATION_STATE");
        expect(onYouTube()).toEqual({ playlists, items: added });
        return;
      }
      const recovery = await next.proposeResume(op.operation_id);
      if (added === ITEMS) {
        expect(recovery).toMatchObject({ nothing_missing: true, operation: { state: "completed", verified: true } });
      } else {
        const preview = recovery.proposal!;
        expect(preview.items.map((i) => i.video_id)).toEqual(p.items.slice(added).map((i) => i.video_id));
        expect(await code(next.resume(op.operation_id, p.proposal_id, preview.revision))).toBe("APPROVAL_REQUIRED");
        await approve(next, p.proposal_id, preview.revision);
        expect(await next.resume(op.operation_id, p.proposal_id, preview.revision)).toMatchObject({ state: "completed", verified: true });
      }
      expect(w.youtube.playlists.size).toBe(1);
      expect([...w.youtube.playlists.values()][0]!.items).toEqual(p.items.map((i) => i.video_id));
      expect(w.youtube.writes).toBe(1 + ITEMS);
    });

    it("recovers again when the server also stops during a resume, and replays its resume_key", async () => {
      const w = world();
      const first = w.server();
      const p = await first.propose();
      await approve(first, p.proposal_id);
      let crashed = w.crashAt("saved 1");
      void first.create(p.proposal_id).catch(() => undefined);
      await crashed;
      w.now += OPERATION_LEASE_MS;

      const second = w.server();
      const op = await second.create(p.proposal_id);
      const preview = (await second.proposeResume(op.operation_id)).proposal!;
      await approve(second, p.proposal_id, preview.revision);
      crashed = w.crashAt("after 1");
      void second.resume(op.operation_id, p.proposal_id, preview.revision).catch(() => undefined);
      await crashed;
      w.now += OPERATION_LEASE_MS;

      const third = w.server();
      const writes = w.youtube.writes;
      expect((await third.resume(op.operation_id, p.proposal_id, preview.revision)).operation_id).toBe(op.operation_id);
      expect(w.youtube.writes).toBe(writes);
      expect((await third.status(op.operation_id)).state).toBe("uncertain");
      const last = (await third.proposeResume(op.operation_id)).proposal!;
      expect(last.items.map((i) => i.video_id)).toEqual([p.items[2]!.video_id]);
      await approve(third, p.proposal_id, last.revision);
      expect((await third.resume(op.operation_id, p.proposal_id, last.revision, "resume-key-2")).state).toBe("completed");
      expect([...w.youtube.playlists.values()][0]!.items).toEqual(p.items.map((i) => i.video_id));
    });

    it("a frozen server that wakes up after its lease cannot write or overwrite the newer result", async () => {
      const w = world();
      const frozen = w.server();
      const p = await frozen.propose();
      await approve(frozen, p.proposal_id);
      const crashed = w.crashAt("before 2");
      const late = frozen.create(p.proposal_id);
      await crashed;
      w.now += OPERATION_LEASE_MS;

      const next = w.server();
      const op = await next.create(p.proposal_id);
      const preview = (await next.proposeResume(op.operation_id)).proposal!;
      await approve(next, p.proposal_id, preview.revision);
      expect((await next.resume(op.operation_id, p.proposal_id, preview.revision)).state).toBe("completed");
      const writes = w.youtube.writes;

      w.unfreeze();
      await late.catch(() => undefined);
      expect(w.youtube.writes).toBe(writes);
      expect(await next.status(op.operation_id)).toMatchObject({ state: "completed", verified: true });
    });

    it("stops as uncertain when progress cannot be saved after a confirmed write", async () => {
      const w = world();
      const s = w.server();
      const p = await s.propose();
      await approve(s, p.proposal_id);
      const update = s.store.updateOperation.bind(s.store);
      let failed = false;
      s.store.updateOperation = async (op) => {
        if (!failed && op.playlist_id) { failed = true; throw new AppError(ErrorCode.SERVICE_UNAVAILABLE, "down"); }
        return update(op);
      };
      const op = await s.create(p.proposal_id);
      expect(op).toMatchObject({ state: "uncertain", playlist_id: expect.any(String) });
      expect(w.youtube.writes).toBe(1);
      expect((await w.server().status(op.operation_id)).state).toBe("uncertain");
    });
  });

  describe("approvals and keys are used once, across servers (FR-5.11, NFR-SEC-04)", () => {
    it("concurrent creates with the same key make one playlist", async () => {
      const w = world();
      const [a, b] = [w.server(), w.server()];
      const p = await a.propose();
      await approve(a, p.proposal_id);
      const results = await Promise.all([a, b, a, b].map((s) => s.create(p.proposal_id)));
      expect(new Set(results.map((r) => r.operation_id)).size).toBe(1);
      expect(w.youtube.playlists.size).toBe(1);
      expect(w.youtube.writes).toBe(1 + ITEMS);
    });

    it("concurrent creates with different keys cannot share one approval", async () => {
      const w = world();
      const [a, b] = [w.server(), w.server()];
      const p = await a.propose();
      await approve(a, p.proposal_id);
      const results = await Promise.all([code(a.create(p.proposal_id, "creation-key-a")), code(b.create(p.proposal_id, "creation-key-b"))]);
      expect(results.sort()).toEqual(["APPROVAL_REQUIRED", "ok"]);
      expect(w.youtube.playlists.size).toBe(1);
    });

    it("a used approval cannot be replayed after a restart, by a new key or by its page", async () => {
      const w = world();
      const first = w.server();
      const p = await first.propose();
      const token = await approve(first, p.proposal_id);
      await first.create(p.proposal_id);
      const writes = w.youtube.writes;
      const next = w.server();
      expect(await code(next.create(p.proposal_id, "another-key"))).toBe("APPROVAL_REQUIRED");
      expect((await next.svc.approvalPage(token)).state).toBe("used");
      expect((await next.svc.decide(token, "a".repeat(43), "approve")).ok).toBe(false);
      expect(w.youtube.writes).toBe(writes);
    });

    it("only one of two simultaneous decisions counts", async () => {
      const w = world();
      const [a, b] = [w.server(), w.server()];
      const p = await a.propose();
      const token = await a.approvalToken(p.proposal_id);
      const { csrf } = await a.svc.approvalPage(token);
      const results = await Promise.all([a.svc.decide(token, csrf!, "approve"), b.svc.decide(token, csrf!, "cancel")]);
      expect(results.filter((r) => r.ok)).toHaveLength(1);
    });

    it("an approval survives a restart but still expires after ten minutes", async () => {
      const w = world();
      const first = w.server();
      const [p, late] = [await first.propose(), await first.propose()];
      await approve(first, p.proposal_id);
      await approve(first, late.proposal_id);
      expect((await w.server().create(p.proposal_id)).state).toBe("completed");
      w.now += PROPOSAL_TTL_MS;
      expect(await code(w.server().create(late.proposal_id, "late-key"))).toBe("PROPOSAL_EXPIRED");
      expect(w.youtube.playlists.size).toBe(1);
    });
  });

  describe("records belong to one account (NFR-SEC-02)", () => {
    it("another account cannot see or use previews, approvals or operations", async () => {
      const w = world();
      const mine = w.server();
      const p = await mine.propose();
      const token = await approve(mine, p.proposal_id);
      const other = w.server(w.other);
      expect(await code(other.create(p.proposal_id))).toBe("NOT_FOUND");
      expect((await other.svc.approvalPage(token)).state).toBe("unknown");
      const op = await mine.create(p.proposal_id);
      expect(await code(other.status(op.operation_id))).toBe("NOT_FOUND");
      expect(await code(other.proposeResume(op.operation_id))).toBe("NOT_FOUND");
      // The creation key is also per account: here it is unused, so only the preview is missing.
      expect(await code(other.create(p.proposal_id))).toBe("NOT_FOUND");
      expect(w.youtube.playlists.size).toBe(1);
    });

    it("disconnecting deletes only that account's records, for every server", async () => {
      const w = world();
      const [mine, other] = [w.server(), w.server(w.other)];
      const p = await mine.propose();
      await approve(mine, p.proposal_id);
      const op = await mine.create(p.proposal_id);
      const theirs = await other.propose();
      await approve(other, theirs.proposal_id);
      await mine.svc.forgetAccount(w.me.channelId);
      const next = w.server();
      expect(await code(next.status(op.operation_id))).toBe("NOT_FOUND");
      expect(await code(next.create(p.proposal_id, "after-disconnect"))).toBe("NOT_FOUND");
      expect((await w.server(w.other).create(theirs.proposal_id)).state).toBe("completed");
    });

    it("stores no page or CSRF token (NFR-SEC-01)", async () => {
      const w = world();
      const s = w.server();
      const p = await s.propose();
      const token = await s.approvalToken(p.proposal_id);
      const { csrf } = await s.svc.approvalPage(token);
      const saved = JSON.stringify(await s.store.approvalFor(w.me.channelId, p.proposal_id, 1));
      expect(saved).toContain("token_hash");
      expect(saved).not.toContain(token);
      expect(saved).not.toContain(csrf!);
    });
  });
}
