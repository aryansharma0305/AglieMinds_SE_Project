import type { TopicLink } from "../worker/scoringClient.js";
import type { TopicPathSelection } from "./topicPath.js";
import type { PlaylistPrivacy } from "../providers/types.js";

export interface ProposalItem {
  position: number;
  video_id: string;
  title: string;
  channel_title: string | null;
  duration_seconds: number;
  score: number;
  matched_terms: string[];
}

export interface PlaylistConstraints {
  topic_path?: TopicPathSelection;
  topic: string;
  total_duration_seconds: number;
  min_total_duration_seconds: number;
  max_video_duration_seconds: number;
  language: string;
  max_items: number;
  seed_video_id: string | null;
}

/** FR-5.6: a saved, exact preview. Revisions > 1 are resume previews of the same proposal. */
export interface Proposal {
  proposal_id: string;
  revision: number;
  kind: "create" | "resume";
  channel_id: string;
  channel_title: string | null;
  items: ProposalItem[];
  /** Exact approved metadata link evidence for topic paths, including both endpoints. */
  topic_path_links?: TopicLink[];
  constraints: PlaylistConstraints;
  title: string;
  description: string;
  privacy: PlaylistPrivacy;
  total_duration_seconds: number;
  created_at: number;
  expires_at: number;
  fingerprint: string;
  /** Resume previews only. */
  operation_id?: string;
  playlist_id?: string;
  /** Full approved order of the original playlist, used to place resumed items. */
  approved_order?: string[];
}

export type ApprovalState = "pending" | "approved" | "cancelled" | "used" | "invalidated";

/** FR-5.7: recorded only by the local approval page; single use. */
export interface Approval {
  /** SHA-256 of the page token. The token itself exists only in the approval link (NFR-SEC-01). */
  token_hash: string;
  proposal_id: string;
  revision: number;
  fingerprint: string;
  privacy: PlaylistPrivacy;
  channel_id: string;
  state: ApprovalState;
  /** SHA-256 of the latest CSRF token; null once the request is decided. */
  csrf_hash: string | null;
  requested_at: number;
  decided_at: number | null;
  expires_at: number;
}

export type OperationState = "in_progress" | "completed" | "partial" | "uncertain" | "failed";

/** FR-5.11: saved before any write, keyed per account by the creation key. */
export interface Operation {
  operation_id: string;
  channel_id: string;
  idempotency_key: string;
  proposal_id: string;
  revision: number;
  fingerprint: string;
  state: OperationState;
  playlist_id: string | null;
  title: string;
  privacy: PlaylistPrivacy;
  approved_video_ids: string[];
  added_video_ids: string[];
  writes_attempted: number;
  created_at: number;
  updated_at: number;
  last_error: { code: string; message: string } | null;
  verified: boolean;
  /** Which revision/fingerprint each resume_key was used with. */
  resume_keys: { key: string; revision: number; fingerprint: string }[];
  /** Saved just before a YouTube write and cleared just after it. Still set after a crash = that write's result is unknown. */
  pending_write: { kind: "playlist" | "item"; video_id: string | null } | null;
  /** While in_progress, the running writer owns the operation until this time and extends it with every save. */
  lease_until: number;
  /** Increases with every save. A save from an older version is rejected, so only one writer can make progress. */
  version: number;
  /** Creation or resume claim plus OPERATION_RETENTION_MS. */
  purge_at: number;
}

/** Operations are kept for seven days after the last creation/resume claim, then deleted. */
export const OPERATION_RETENTION_MS = 7 * 24 * 3600_000;
/** Expired previews and approvals stay briefly, so that a late call gets "expired" instead of "not found". */
export const EXPIRED_GRACE_MS = 3600_000;

/**
 * Proposals, approvals and operations (NFR-REL-01, NFR-REL-02). Every lookup and change is limited to the
 * owning channel (NFR-SEC-02). Returned objects are copies: changes count only once they are saved.
 * Methods returning a boolean make one atomic change and return false when the expected state no longer holds.
 */
export interface PlaylistStore {
  /** False when this revision already exists. Previews never change after they are saved. */
  saveProposal(p: Proposal): Promise<boolean>;
  getProposal(channelId: string, id: string, revision: number): Promise<Proposal | undefined>;
  latestRevision(channelId: string, id: string): Promise<number>;
  /** Keep every revision of a proposal for as long as the operation that uses it. */
  keepProposal(channelId: string, id: string, until: number): Promise<void>;

  /** Replaces any earlier unused approval request for the same revision. */
  saveApproval(a: Approval): Promise<void>;
  approvalByToken(channelId: string, tokenHash: string): Promise<Approval | undefined>;
  approvalFor(channelId: string, proposalId: string, revision: number): Promise<Approval | undefined>;
  /** New CSRF token for a pending, unexpired request. */
  setCsrf(channelId: string, tokenHash: string, csrfHash: string, now: number): Promise<boolean>;
  /** pending -> approved, cancelled or invalidated, only with the current CSRF token and before expiry. */
  decideApproval(channelId: string, tokenHash: string, csrfHash: string, state: "approved" | "cancelled" | "invalidated", now: number): Promise<boolean>;
  /** approved -> used, once, for exactly this fingerprint. */
  consumeApproval(a: Approval, now: number): Promise<boolean>;

  getOperation(channelId: string, id: string): Promise<Operation | undefined>;
  operationByKey(channelId: string, key: string): Promise<Operation | undefined>;
  /** False when the channel already used this creation key (FR-5.11). */
  insertOperation(op: Operation): Promise<boolean>;
  /** Saves the whole operation if nobody saved it since `op.version`, and then increases `op.version`. */
  updateOperation(op: Operation): Promise<boolean>;
  /** Undo a claim that never reached YouTube. */
  deleteOperation(op: Operation): Promise<void>;

  /** FR-6.5 / FR-7.3: delete everything owned by a disconnected account. */
  forgetChannel(channelId: string): Promise<void>;
  close(): Promise<void>;
}

/** Fixture mode and tests. Each method body runs without awaiting, so every change is atomic. */
export class MemoryPlaylistStore implements PlaylistStore {
  private proposals = new Map<string, { value: Proposal; purgeAt: number }>(); // `${id}#${revision}`
  private approvals = new Map<string, Approval>(); // token_hash
  private operations = new Map<string, Operation>(); // operation_id

  async saveProposal(p: Proposal) {
    this.prune(p.created_at);
    const key = `${p.proposal_id}#${p.revision}`;
    if (this.proposals.has(key)) return false;
    this.proposals.set(key, { value: structuredClone(p), purgeAt: p.expires_at + EXPIRED_GRACE_MS });
    return true;
  }

  async getProposal(channelId: string, id: string, revision: number) {
    const p = this.proposals.get(`${id}#${revision}`)?.value;
    return p?.channel_id === channelId ? structuredClone(p) : undefined;
  }

  async latestRevision(channelId: string, id: string) {
    let max = 0;
    for (const { value: p } of this.proposals.values()) if (p.proposal_id === id && p.channel_id === channelId) max = Math.max(max, p.revision);
    return max;
  }

  async keepProposal(channelId: string, id: string, until: number) {
    for (const p of this.proposals.values()) if (p.value.proposal_id === id && p.value.channel_id === channelId) p.purgeAt = Math.max(p.purgeAt, until);
  }

  async saveApproval(a: Approval) {
    for (const [token, old] of this.approvals) {
      if (old.channel_id === a.channel_id && old.proposal_id === a.proposal_id && old.revision === a.revision && old.state !== "used") this.approvals.delete(token);
    }
    this.approvals.set(a.token_hash, structuredClone(a));
  }

  async approvalByToken(channelId: string, tokenHash: string) {
    const a = this.approvals.get(tokenHash);
    return a?.channel_id === channelId ? structuredClone(a) : undefined;
  }

  async approvalFor(channelId: string, proposalId: string, revision: number) {
    let found: Approval | undefined;
    for (const a of this.approvals.values()) if (a.channel_id === channelId && a.proposal_id === proposalId && a.revision === revision) found = a;
    return found && structuredClone(found);
  }

  async setCsrf(channelId: string, tokenHash: string, csrfHash: string, now: number) {
    const a = this.approvals.get(tokenHash);
    if (!a || a.channel_id !== channelId || a.state !== "pending" || now >= a.expires_at) return false;
    a.csrf_hash = csrfHash;
    return true;
  }

  async decideApproval(channelId: string, tokenHash: string, csrfHash: string, state: "approved" | "cancelled" | "invalidated", now: number) {
    const a = this.approvals.get(tokenHash);
    if (!a || a.channel_id !== channelId || a.state !== "pending" || a.csrf_hash !== csrfHash || now >= a.expires_at) return false;
    a.state = state; a.csrf_hash = null; a.decided_at = now;
    return true;
  }

  async consumeApproval(expected: Approval, now: number) {
    const a = this.approvals.get(expected.token_hash);
    if (!a || a.channel_id !== expected.channel_id || a.state !== "approved" || a.fingerprint !== expected.fingerprint || now >= a.expires_at) return false;
    a.state = "used";
    return true;
  }

  async getOperation(channelId: string, id: string) {
    const op = this.operations.get(id);
    return op?.channel_id === channelId ? structuredClone(op) : undefined;
  }

  async operationByKey(channelId: string, key: string) {
    for (const op of this.operations.values()) if (op.channel_id === channelId && op.idempotency_key === key) return structuredClone(op);
    return undefined;
  }

  async insertOperation(op: Operation) {
    for (const old of this.operations.values()) if (old.channel_id === op.channel_id && old.idempotency_key === op.idempotency_key) return false;
    this.operations.set(op.operation_id, structuredClone(op));
    return true;
  }

  async updateOperation(op: Operation) {
    const old = this.operations.get(op.operation_id);
    if (!old || old.channel_id !== op.channel_id || old.version !== op.version) return false;
    op.version++;
    this.operations.set(op.operation_id, structuredClone(op));
    return true;
  }

  async deleteOperation(op: Operation) {
    const old = this.operations.get(op.operation_id);
    if (old && old.channel_id === op.channel_id && old.version === op.version) this.operations.delete(op.operation_id);
  }

  async forgetChannel(channelId: string) {
    for (const [k, p] of this.proposals) if (p.value.channel_id === channelId) this.proposals.delete(k);
    for (const [k, a] of this.approvals) if (a.channel_id === channelId) this.approvals.delete(k);
    for (const [k, o] of this.operations) if (o.channel_id === channelId) this.operations.delete(k);
  }

  async close() { /* nothing to close */ }

  private prune(now: number) {
    for (const [k, p] of this.proposals) if (now >= p.purgeAt) this.proposals.delete(k);
    for (const [k, a] of this.approvals) if (now >= a.expires_at + EXPIRED_GRACE_MS) this.approvals.delete(k);
    for (const [k, o] of this.operations) if (now >= o.purge_at) this.operations.delete(k);
  }
}
