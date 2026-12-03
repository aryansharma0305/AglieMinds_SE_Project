import { MongoClient, MongoServerError, type Collection } from "mongodb";
import { AppError, ErrorCode } from "../core/errors.js";
import { logger } from "../core/logger.js";
import { EXPIRED_GRACE_MS, type Approval, type Operation, type PlaylistStore, type Proposal } from "./playlistStore.js";

/** Stored form: a fixed string ID and a deletion date that MongoDB's TTL index acts on. */
type Stored<T> = Omit<T, "purge_at"> & { _id: string; purge_at: Date };
type StoredProposal = Stored<Proposal>;
type StoredApproval = Stored<Approval>;
type StoredOperation = Stored<Operation>;

const proposalKey = (id: string, revision: number) => `${id}#${revision}`;
const isDuplicate = (error: unknown) => error instanceof MongoServerError && error.code === 11000;

const toProposal = ({ _id, purge_at, ...p }: StoredProposal): Proposal => p;
const toApproval = ({ _id, purge_at, ...a }: StoredApproval): Approval => a;
const toOperation = ({ _id, purge_at, ...op }: StoredOperation): Operation => ({ ...op, purge_at: purge_at.getTime() });
const fromOperation = (op: Operation): StoredOperation => ({ ...op, _id: op.operation_id, purge_at: new Date(op.purge_at) });

/**
 * Durable playlist records for live mode (NFR-REL-01, NFR-REL-02). Every change is one atomic single-document
 * update, so a standalone MongoDB is enough. Filters are built here from typed values and always contain the
 * channel ID; no caller object is ever used as a filter (NFR-SEC-05). Tokens are stored only as SHA-256 hashes.
 */
export class MongoPlaylistStore implements PlaylistStore {
  private mongo: MongoClient;
  private proposals: Collection<StoredProposal>;
  private approvals: Collection<StoredApproval>;
  private operations: Collection<StoredOperation>;
  private opening: Promise<void> | null = null;

  constructor(options: { mongoUrl: string; database: string }) {
    this.mongo = new MongoClient(options.mongoUrl, {
      serverSelectionTimeoutMS: 1500, connectTimeoutMS: 1500, socketTimeoutMS: 3000, retryWrites: false, ignoreUndefined: true,
      writeConcern: { w: "majority", journal: true, wtimeoutMS: 2000 },
    });
    const db = this.mongo.db(options.database);
    this.proposals = db.collection<StoredProposal>("playlist_proposals");
    this.approvals = db.collection<StoredApproval>("playlist_approvals");
    this.operations = db.collection<StoredOperation>("playlist_operations");
  }

  private async run<T>(action: () => Promise<T>): Promise<T> {
    try {
      this.opening ??= this.open();
      await this.opening;
    } catch (err) { this.opening = null; throw this.unavailable(err); } // Never cache a failed connection; the next call tries again.
    try { return await action(); }
    catch (err) { throw this.unavailable(err); }
  }

  private async open() {
    await this.mongo.connect();
    await Promise.all([
      this.proposals.createIndex({ channel_id: 1, proposal_id: 1, revision: 1 }, { unique: true }),
      this.approvals.createIndex({ channel_id: 1, proposal_id: 1, revision: 1 }),
      // FR-5.11: one operation per account and creation key, whichever process asks first.
      this.operations.createIndex({ channel_id: 1, idempotency_key: 1 }, { unique: true }),
      ...[this.proposals, this.approvals, this.operations].map((c) => (c as unknown as Collection).createIndex({ purge_at: 1 }, { expireAfterSeconds: 0 })),
    ]);
  }

  /** The driver's message can contain the connection string, so it is not passed on. */
  private unavailable(err: unknown) {
    logger.warn("playlist store unavailable", { err: err instanceof Error ? err.name : typeof err });
    return new AppError(ErrorCode.SERVICE_UNAVAILABLE, "Playlist records cannot be read or saved right now. Check that MongoDB is running, then try again.", { reason: "playlist_store" });
  }

  saveProposal(p: Proposal) {
    return this.run(async () => {
      try { await this.proposals.insertOne({ ...p, _id: proposalKey(p.proposal_id, p.revision), purge_at: new Date(p.expires_at + EXPIRED_GRACE_MS) }); return true; }
      catch (error) { if (isDuplicate(error)) return false; throw error; }
    });
  }

  getProposal(channelId: string, id: string, revision: number) {
    return this.run(async () => {
      const p = await this.proposals.findOne({ _id: proposalKey(id, revision), channel_id: channelId });
      return p ? toProposal(p) : undefined;
    });
  }

  latestRevision(channelId: string, id: string) {
    return this.run(async () => (await this.proposals.findOne({ channel_id: channelId, proposal_id: id }, { sort: { revision: -1 } }))?.revision ?? 0);
  }

  keepProposal(channelId: string, id: string, until: number) {
    return this.run(async () => { await this.proposals.updateMany({ channel_id: channelId, proposal_id: id }, { $max: { purge_at: new Date(until) } }); });
  }

  saveApproval(a: Approval) {
    return this.run(async () => {
      await this.approvals.deleteMany({ channel_id: a.channel_id, proposal_id: a.proposal_id, revision: a.revision, state: { $ne: "used" } });
      await this.approvals.insertOne({ ...a, _id: a.token_hash, purge_at: new Date(a.expires_at + EXPIRED_GRACE_MS) });
    });
  }

  approvalByToken(channelId: string, tokenHash: string) {
    return this.run(async () => {
      const a = await this.approvals.findOne({ _id: tokenHash, channel_id: channelId });
      return a ? toApproval(a) : undefined;
    });
  }

  approvalFor(channelId: string, proposalId: string, revision: number) {
    return this.run(async () => {
      const a = await this.approvals.findOne({ channel_id: channelId, proposal_id: proposalId, revision }, { sort: { requested_at: -1 } });
      return a ? toApproval(a) : undefined;
    });
  }

  setCsrf(channelId: string, tokenHash: string, csrfHash: string, now: number) {
    return this.run(async () => (await this.approvals.updateOne(
      { _id: tokenHash, channel_id: channelId, state: "pending", expires_at: { $gt: now } }, { $set: { csrf_hash: csrfHash } })).matchedCount === 1);
  }

  decideApproval(channelId: string, tokenHash: string, csrfHash: string, state: "approved" | "cancelled" | "invalidated", now: number) {
    return this.run(async () => (await this.approvals.updateOne(
      { _id: tokenHash, channel_id: channelId, state: "pending", csrf_hash: csrfHash, expires_at: { $gt: now } },
      { $set: { state, csrf_hash: null, decided_at: now } })).matchedCount === 1);
  }

  consumeApproval(a: Approval, now: number) {
    return this.run(async () => (await this.approvals.updateOne(
      { _id: a.token_hash, channel_id: a.channel_id, state: "approved", fingerprint: a.fingerprint, expires_at: { $gt: now } },
      { $set: { state: "used" } })).matchedCount === 1);
  }

  getOperation(channelId: string, id: string) {
    return this.run(async () => {
      const op = await this.operations.findOne({ _id: id, channel_id: channelId });
      return op ? toOperation(op) : undefined;
    });
  }

  operationByKey(channelId: string, key: string) {
    return this.run(async () => {
      const op = await this.operations.findOne({ channel_id: channelId, idempotency_key: key });
      return op ? toOperation(op) : undefined;
    });
  }

  insertOperation(op: Operation) {
    return this.run(async () => {
      try { await this.operations.insertOne(fromOperation(op)); return true; }
      catch (error) { if (isDuplicate(error)) return false; throw error; }
    });
  }

  updateOperation(op: Operation) {
    return this.run(async () => {
      const { _id, ...next } = fromOperation({ ...op, version: op.version + 1 });
      const saved = await this.operations.replaceOne({ _id, channel_id: op.channel_id, version: op.version }, next);
      if (saved.matchedCount !== 1) return false;
      op.version++;
      return true;
    });
  }

  deleteOperation(op: Operation) {
    return this.run(async () => { await this.operations.deleteOne({ _id: op.operation_id, channel_id: op.channel_id, version: op.version }); });
  }

  forgetChannel(channelId: string) {
    return this.run(async () => {
      // Approvals first: without them nothing else can lead to a write.
      await this.approvals.deleteMany({ channel_id: channelId });
      await this.operations.deleteMany({ channel_id: channelId });
      await this.proposals.deleteMany({ channel_id: channelId });
    });
  }

  async close() { await this.mongo.close(); }
}
