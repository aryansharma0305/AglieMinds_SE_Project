import { randomUUID } from "node:crypto";
import { makeQuotaScope, runQuotaScope } from "../quota/scope.js";

/** Per-request ID and warnings collected while handling a tool call. */
export class RequestContext {
  readonly requestId = randomUUID();
  readonly startedAt = Date.now();
  readonly warnings: string[] = [];
  readonly quotaScope = makeQuotaScope(this.requestId);

  run<T>(action: () => Promise<T>): Promise<T> { return runQuotaScope(this.quotaScope, action); }

  warn(msg: string) {
    if (!this.warnings.includes(msg)) this.warnings.push(msg);
  }
}
