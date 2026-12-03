import { describe, expect, it } from "vitest";
import { MongoPlaylistStore } from "../src/services/mongoPlaylistStore.js";
import { MemoryPlaylistStore } from "../src/services/playlistStore.js";
import { playlistRecoveryCases } from "./playlist-recovery.cases.js";

describe("playlist recovery with the in-memory store", () => {
  playlistRecoveryCases(() => {
    const records = new MemoryPlaylistStore();
    // Each server gets its own object over the same records, so test hooks on one server do not affect another.
    return { open: () => Object.create(records) as MemoryPlaylistStore, close: async () => {} };
  });
});

it("an unreachable MongoDB gives a safe error instead of falling back to memory", async () => {
  const store = new MongoPlaylistStore({ mongoUrl: "mongodb://user:secret@127.0.0.1:1", database: "unused" });
  const err = await store.operationByKey("UCme", "key").catch((e) => e);
  expect(err).toMatchObject({ code: "SERVICE_UNAVAILABLE", reason: "playlist_store" });
  expect(err.message).not.toMatch(/secret|127\.0\.0\.1/);
  await store.close();
}, 10_000);
