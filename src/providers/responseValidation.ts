import { z } from "zod";

// Validate fields consumed by services before putting live metadata into a shared cache.
const text = z.string().optional();
const response = z.object({
  items: z.array(z.object({
    id: z.union([z.string(), z.object({ videoId: text, channelId: text }).passthrough()]).optional(),
    snippet: z.object({ title: text, description: text, channelId: text, channelTitle: text, categoryId: text, publishedAt: text,
      defaultLanguage: text, defaultAudioLanguage: text, liveBroadcastContent: text, customUrl: text,
      tags: z.array(z.string()).optional(), resourceId: z.object({ videoId: text, channelId: text }).passthrough().optional(), position: z.number().optional() }).passthrough().optional(),
    contentDetails: z.object({ itemCount: z.number().int().nonnegative().optional(), duration: text, videoId: text, regionRestriction: z.object({ allowed: z.array(z.string()).optional(), blocked: z.array(z.string()).optional() }).passthrough().optional(),
      relatedPlaylists: z.object({ uploads: text }).passthrough().optional() }).passthrough().optional(),
    status: z.object({ privacyStatus: text }).passthrough().optional(),
  }).passthrough()).optional(),
  nextPageToken: text,
  pageInfo: z.object({ totalResults: z.number().int().nonnegative().optional() }).passthrough().optional(),
}).passthrough();
// Unreadable playlist entries still occupy positions. Validate the envelope, then let
// the public adapter turn individual malformed slots into unavailable entries.
const playlistItemsResponse = z.object({
  items: z.array(z.unknown()).optional(), nextPageToken: text,
  pageInfo: z.object({ totalResults: z.number().int().nonnegative().optional() }).passthrough().optional(),
}).passthrough();
export const validYouTubeResponse = (body: unknown, resource?: string) =>
  (resource === "playlistItems" ? playlistItemsResponse : response).safeParse(body).success;
