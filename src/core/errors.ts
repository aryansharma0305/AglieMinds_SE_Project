export const ErrorCode = {
  INVALID_INPUT: "INVALID_INPUT",
  AUTH_REQUIRED: "AUTH_REQUIRED",
  VIDEO_UNAVAILABLE: "VIDEO_UNAVAILABLE",
  CHANNEL_UNAVAILABLE: "CHANNEL_UNAVAILABLE",
  INSUFFICIENT_DATA: "INSUFFICIENT_DATA",
  PROVIDER_FAILURE: "PROVIDER_FAILURE",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  INTERNAL: "INTERNAL",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class AppError extends Error {
  /** Underlying reason (e.g. a YouTube error reason) for logs only; never shown to the client. */
  readonly reason?: string;

  constructor(readonly code: ErrorCode, message: string, opts: { reason?: string } = {}) {
    super(message);
    this.name = "AppError";
    this.reason = opts.reason;
  }
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) return err;
  return new AppError(ErrorCode.INTERNAL, "An unexpected internal error occurred. Check the server logs.");
}
