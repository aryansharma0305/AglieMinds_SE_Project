import { AppError, ErrorCode } from "./errors.js";

/** FR-1.1: resolve a video ID from an ID or a youtube.com / youtu.be URL. */
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YT_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);

export function parseVideoRef(raw: string): string {
  const ref = raw.trim();
  if (VIDEO_ID.test(ref)) return ref;
  if (/^https?:\/\//i.test(ref)) {
    let url: URL | null = null;
    try {
      url = new URL(ref);
    } catch {
      /* fall through */
    }
    if (url) {
      const host = url.hostname.toLowerCase();
      let candidate: string | null | undefined;
      if (host === "youtu.be") candidate = url.pathname.split("/")[1];
      else if (YT_HOSTS.has(host)) {
        candidate = url.pathname === "/watch" ? url.searchParams.get("v") : url.pathname.match(/^\/(shorts|embed|live|v)\/([^/]+)/)?.[2];
      }
      if (candidate && VIDEO_ID.test(candidate)) return candidate;
    }
  }
  throw new AppError(ErrorCode.INVALID_INPUT, "Not a valid YouTube video reference. Provide an 11-character video ID or a youtube.com / youtu.be link.");
}

export const videoUrl = (id: string) => `https://www.youtube.com/watch?v=${id}`;

export type ChannelRef = { id: string } | { forHandle: string };
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
// Handles may contain letters from non-Latin scripts. YouTube resolves existence.
const HANDLE = /^@[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\u00b7-]{0,29}$/u;
const CHANNEL_TAB = /^(videos|shorts|streams|featured|playlists|community|about)$/;

function validHandle(value: string): boolean {
  if (!HANDLE.test(value) || /[_.\u00b7-]$/.test(value)) return false;
  const name = value.slice(1);
  const length = [...name].length;
  // Script-specific lengths from YouTube's handle naming guidelines.
  // Mixed-script assignment/existence is resolved by YouTube, not guessed here.
  if (/[\p{Script=Han}\p{Script=Hangul}]/u.test(name) &&
      /^[\p{Script=Han}\p{Script=Hangul}\p{N}_.\u00b7-]+$/u.test(name)) return length <= 10;
  if (/[\p{Script=Ethiopic}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(name) &&
      /^[\p{Script=Ethiopic}\p{Script=Hiragana}\p{Script=Katakana}\p{M}\p{N}_.\u00b7-]+$/u.test(name)) return length >= 2 && length <= 20;
  return length >= 3 && length <= 30;
}

/** FR-2.1: parse locally; resolve only via channels.list, never by fetching a user URL. */
export function parseChannelRef(raw: string): ChannelRef {
  const ref = raw.trim();
  const invalid = () => new AppError(ErrorCode.INVALID_INPUT,
    "Not a valid YouTube channel reference. Use a UC channel ID, @handle, or youtube.com/channel/ID or youtube.com/@handle URL; custom /c/ and /user/ links are unsupported.");
  if (!ref || ref.length > 2048) throw invalid();
  if (CHANNEL_ID.test(ref)) return { id: ref };
  if (validHandle(ref)) return { forHandle: ref };
  try {
    const url = new URL(ref);
    if (!["http:", "https:"].includes(url.protocol) || !YT_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password || url.port) throw invalid();
    const parts = url.pathname.replace(/\/$/, "").split("/").slice(1).map(decodeURIComponent);
    if (parts[0] === "channel" && CHANNEL_ID.test(parts[1] ?? "") &&
        (parts.length === 2 || (parts.length === 3 && CHANNEL_TAB.test(parts[2]!)))) return { id: parts[1]! };
    if (validHandle(parts[0] ?? "") &&
        (parts.length === 1 || (parts.length === 2 && CHANNEL_TAB.test(parts[1]!)))) return { forHandle: parts[0]! };
  } catch { /* malformed URL, encoding or unsupported form */ }
  throw invalid();
}

export const channelUrl = (id: string) => `https://www.youtube.com/channel/${id}`;

/** Public playlist references: parse locally; never fetch a user-supplied URL. */
export function parsePlaylistRef(raw: string): string {
  const ref = raw.trim();
  const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
  if (ref.length <= 2048 && idPattern.test(ref)) return ref;
  try {
    const url = new URL(ref);
    const id = url.searchParams.get("list");
    if (ref.length <= 2048 && ["http:", "https:"].includes(url.protocol) && YT_HOSTS.has(url.hostname.toLowerCase()) &&
        !url.username && !url.password && !url.port && ["/playlist", "/watch"].includes(url.pathname) && id && idPattern.test(id)) return id;
  } catch { /* Invalid or unsupported reference. */ }
  throw new AppError(ErrorCode.INVALID_INPUT, "Not a valid YouTube playlist reference. Provide a playlist ID or a youtube.com/playlist?list=ID link.");
}
export const playlistUrl = (id: string) => `https://www.youtube.com/playlist?list=${id}`;
