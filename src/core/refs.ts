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
