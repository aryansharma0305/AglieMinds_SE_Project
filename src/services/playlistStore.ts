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
  page_token: string;
  proposal_id: string;
  revision: number;
  fingerprint: string;
  privacy: PlaylistPrivacy;
  channel_id: string;
  state: ApprovalState;
  csrf: string | null;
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
  /** resume_key -> revision/fingerprint it was used with. */
  resume_keys: Record<string, { revision: number; fingerprint: string }>;
}

/**
 * In-memory repositories scoped by channel (NFR-SEC-02). Same shape as the planned MongoDB
 * repositories so they can be swapped later. Every lookup checks the owning channel.
 */
export class PlaylistStore {
  private proposals = new Map<string, Proposal>(); // `${id}#${revision}`
  private approvals = new Map<string, Approval>(); // page_token
  private operations = new Map<string, Operation>(); // operation_id
  private opKeys = new Map<string, string>(); // `${channel}#${key}` -> operation_id

  saveProposal(p: Proposal) { this.proposals.set(`${p.proposal_id}#${p.revision}`, p); }

  getProposal(channelId: string, id: string, revision: number): Proposal | undefined {
    const p = this.proposals.get(`${id}#${revision}`);
    return p && p.channel_id === channelId ? p : undefined;
  }

  latestRevision(channelId: string, id: string): number {
    let max = 0;
    for (const p of this.proposals.values()) if (p.proposal_id === id && p.channel_id === channelId) max = Math.max(max, p.revision);
    return max;
  }

  saveApproval(a: Approval) {
    // A new request replaces any earlier approval for the same revision.
    for (const [token, old] of this.approvals) {
      if (old.proposal_id === a.proposal_id && old.revision === a.revision && old.state === "pending") old.state = "invalidated";
      if (old.proposal_id === a.proposal_id && old.revision === a.revision && old.state !== "used") this.approvals.delete(token);
    }
    this.approvals.set(a.page_token, a);
  }

  approvalByToken(token: string) { return this.approvals.get(token); }

  approvalFor(channelId: string, proposalId: string, revision: number): Approval | undefined {
    let found: Approval | undefined;
    for (const a of this.approvals.values()) {
      if (a.channel_id === channelId && a.proposal_id === proposalId && a.revision === revision) found = a;
    }
    return found;
  }

  getOperation(channelId: string, id: string): Operation | undefined {
    const op = this.operations.get(id);
    return op && op.channel_id === channelId ? op : undefined;
  }

  operationByKey(channelId: string, key: string): Operation | undefined {
    const id = this.opKeys.get(`${channelId}#${key}`);
    return id ? this.operations.get(id) : undefined;
  }

  /** Synchronous insert so concurrent calls with one key cannot both pass (FR-5.11). */
  insertOperation(op: Operation): boolean {
    const k = `${op.channel_id}#${op.idempotency_key}`;
    if (this.opKeys.has(k)) return false;
    this.opKeys.set(k, op.operation_id);
    this.operations.set(op.operation_id, op);
    return true;
  }

  /** FR-6.5 / FR-7.3: everything owned by a disconnected account becomes inaccessible. */
  forgetChannel(channelId: string | null) {
    for (const [k, p] of this.proposals) if (channelId === null || p.channel_id === channelId) this.proposals.delete(k);
    for (const [k, a] of this.approvals) if (channelId === null || a.channel_id === channelId) { a.state = "invalidated"; this.approvals.delete(k); }
    for (const [k, o] of this.operations) if (channelId === null || o.channel_id === channelId) this.operations.delete(k);
    for (const [k, id] of this.opKeys) if (!this.operations.has(id)) this.opKeys.delete(k);
  }
}
