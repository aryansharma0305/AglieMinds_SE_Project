import { describe, expect, it } from "vitest";
import { parseVideoRef } from "../src/core/refs.js";
import { parseIsoDuration, primarySubtag } from "../src/core/text.js";
import { byScoreThenId } from "../src/services/discovery.js";
import { normaliseVideo } from "../src/services/catalog.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { FindSimilarVideosInput } from "../src/mcp/server.js";

describe("parseVideoRef (FR-1.1)", () => {
  const id = "dQw4w9WgXcQ";
  it.each([
    id,
    `https://www.youtube.com/watch?v=${id}`,
    `https://youtu.be/${id}`,
    `https://m.youtube.com/watch?v=${id}&t=10`,
    `https://www.youtube.com/shorts/${id}`,
    `https://www.youtube.com/embed/${id}`,
  ])("resolves equivalent form %s", (ref) => expect(parseVideoRef(ref)).toBe(id));

  it.each(["", "short", `https://evil.com/watch?v=${id}`, `javascript:alert(1)`, "../../etc/passwd", `https://youtube.com.evil.com/watch?v=${id}`])(
    "rejects %s",
    (ref) => expect(() => parseVideoRef(ref)).toThrow(/Not a valid YouTube video reference/),
  );
});

describe("metadata normalisation", () => {
  it("parses durations, leaving unknown as null", () => {
    expect(parseIsoDuration("PT1H2M3S")).toBe(3723);
    expect(parseIsoDuration("PT15M")).toBe(900);
    expect(parseIsoDuration("P0D")).toBe(0);
    expect(parseIsoDuration("")).toBeNull();
    expect(parseIsoDuration("garbage")).toBeNull();
  });

  it("uses primary language subtag", () => {
    expect(primarySubtag("en-US")).toBe("en");
    expect(primarySubtag("zxx-")).toBe("zxx");
    expect(primarySubtag(undefined)).toBeNull();
  });

  it("prefers defaultAudioLanguage over defaultLanguage and tolerates missing fields", () => {
    expect(normaliseVideo({ id: "a", snippet: { defaultAudioLanguage: "es-419", defaultLanguage: "en" } }).language).toBe("es");
    expect(normaliseVideo({ id: "a", snippet: { defaultLanguage: "en-GB" } }).language).toBe("en");
    const bare = normaliseVideo({ id: "a" });
    expect(bare).toMatchObject({ title: "", tags: [], duration_seconds: null, language: null });
  });
});

describe("ranking order (FR-1.3)", () => {
  it("sorts by score desc then ID asc", () => {
    const xs = [
      { id: "c", score: 0.5 },
      { id: "a", score: 0.5 },
      { id: "b", score: 0.9 },
    ].sort(byScoreThenId);
    expect(xs.map((x) => x.id)).toEqual(["b", "a", "c"]);
  });
});

describe("input schema", () => {
  it("applies defaults and normalises language", () => {
    expect(FindSimilarVideosInput.parse({ video_ref: "x", language: "en-US" })).toEqual({ video_ref: "x", limit: 10, language: "en" });
  });
  it.each([{ video_ref: "x", limit: 0 }, { video_ref: "x", limit: 26 }, { video_ref: "x".repeat(2049) }, {}])(
    "rejects %j",
    (input) => expect(FindSimilarVideosInput.safeParse(input).success).toBe(false),
  );
});

describe("fixture provider", () => {
  const p = new FixtureProvider("fixtures/youtube.json");
  it("searches deterministically and pages", async () => {
    const a = await p.searchVideos({ q: "python", maxResults: 5 });
    const b = await p.searchVideos({ q: "python", maxResults: 5 });
    expect(a).toEqual(b);
    expect(a.ids).toHaveLength(5);
    const next = await p.searchVideos({ q: "python", maxResults: 5, pageToken: a.nextPageToken });
    expect(next.ids.some((id) => a.ids.includes(id))).toBe(false);
  });
  it("never returns private videos from search", async () => {
    const r = await p.searchVideos({ q: "python draft", maxResults: 50 });
    expect(r.ids).not.toContain("vid020AAAAA");
  });
});
