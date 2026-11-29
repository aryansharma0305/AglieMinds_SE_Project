/** The quota transport must recheck a write after its own asynchronous accounting/rate waits. */
export const BEFORE_DISPATCH = Symbol("beforeYouTubeDispatch");
export type GuardedRequestInit = RequestInit & { [BEFORE_DISPATCH]?: () => void };
