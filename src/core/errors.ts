export const ErrorCode = {
  NO_TOPIC_PATH: "NO_TOPIC_PATH",
  INVALID_INPUT: "INVALID_INPUT",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  PLAYLIST_UNAVAILABLE: "PLAYLIST_UNAVAILABLE",
  VIDEO_UNAVAILABLE: "VIDEO_UNAVAILABLE",
  CHANNEL_UNAVAILABLE: "CHANNEL_UNAVAILABLE",
  INSUFFICIENT_DATA: "INSUFFICIENT_DATA",
  PROVIDER_FAILURE: "PROVIDER_FAILURE",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  INTERNAL: "INTERNAL",
  // FR-6 account authorisation
  SCOPE_REQUIRED: "SCOPE_REQUIRED",
  CHANNEL_REQUIRED: "CHANNEL_REQUIRED",
  CONFIGURATION_REQUIRED: "CONFIGURATION_REQUIRED",
  // FR-5 playlist proposals, approval and writes
  NOT_FOUND: "NOT_FOUND",
  PROPOSAL_EXPIRED: "PROPOSAL_EXPIRED",
  NO_FEASIBLE_PLAYLIST: "NO_FEASIBLE_PLAYLIST",
  APPROVAL_REQUIRED: "APPROVAL_REQUIRED",
  APPROVAL_EXPIRED: "APPROVAL_EXPIRED",
  APPROVAL_CHANGED: "APPROVAL_CHANGED",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  OPERATION_STATE: "OPERATION_STATE",
  QUOTA_EXCEEDED: "QUOTA_EXCEEDED",
  QUOTA_UNCERTAIN: "QUOTA_UNCERTAIN",
  RATE_LIMITED: "RATE_LIMITED",
  DEADLINE_EXCEEDED: "DEADLINE_EXCEEDED",
  // FR-11 quiz
  QUIZ_INVALID: "QUIZ_INVALID",
  MATERIAL_EXPIRED: "MATERIAL_EXPIRED",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class AppError extends Error {
  /** Underlying reason (e.g. a YouTube error reason) for logs only; never shown to the client. */
  readonly reason?: string;
  readonly coverage?: Record<string, unknown>;
  readonly retryAfterMs?: number;
  /** Structured, client-safe detail such as field-level validation errors (FR-11.3). */
  readonly details?: unknown;

  constructor(readonly code: ErrorCode, message: string, opts: { reason?: string; retryAfterMs?: number; coverage?: Record<string, unknown>; details?: unknown } = {}) {
    super(message);
    this.name = "AppError";
    this.reason = opts.reason;
    this.coverage = opts.coverage;
    this.retryAfterMs = opts.retryAfterMs;
    this.details = opts.details;
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  return new AppError(ErrorCode.INTERNAL, "An unexpected internal error occurred. Check the server logs.");
}
