import { randomUUID } from "node:crypto";

/** Per-request ID and warnings collected while handling a tool call. */
export class RequestContext {
  readonly requestId = randomUUID();
  readonly startedAt = Date.now();
  readonly warnings: string[] = [];

  warn(msg: string) {
    if (!this.warnings.includes(msg)) this.warnings.push(msg);
  }
}
