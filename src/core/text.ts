/** Parse ISO-8601 durations like PT1H2M3S into whole seconds. Unknown/invalid -> null. */
export function parseIsoDuration(iso: string | undefined | null): number | null {
  if (!iso) return null;
  const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const [, d, h, min, s] = m;
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(min ?? 0) * 60 + Number(s ?? 0);
}

/** Primary language subtag, lowercase ("en-US" -> "en"). */
export function primarySubtag(tag: string | undefined | null): string | null {
  if (!tag) return null;
  const p = tag.trim().split(/[-_]/)[0]?.toLowerCase();
  return p && /^[a-z]{2,3}$/.test(p) ? p : null;
}
