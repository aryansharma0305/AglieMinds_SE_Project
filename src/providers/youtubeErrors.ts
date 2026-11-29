/** Only documented reason identifiers may cross the provider boundary. */
export const SOURCE_UNAVAILABLE_REASONS = new Set([
  "forbidden", "insufficientPermissions", "subscriptionForbidden",
  "playlistNotFound", "playlistItemsNotAccessible", "playlistForbidden",
  "playlistOperationUnsupported", "watchLaterNotAccessible", "watchHistoryNotAccessible", "videoNotFound",
]);
const SAFE_REASONS = new Set([
  ...SOURCE_UNAVAILABLE_REASONS, "quotaExceeded", "dailyLimitExceeded", "keyInvalid",
  "accessNotConfigured", "channelNotFound",
  "youtubeSignupRequired", "rateLimitExceeded", "userRateLimitExceeded", "backendError",
]);
export const safeYouTubeReason = (reason: string | undefined, status: number) =>
  reason && SAFE_REASONS.has(reason) ? reason : `http_${status}`;
