import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { describe, expect, it } from "vitest";
import { MongoPlaylistStore } from "../src/services/mongoPlaylistStore.js";
import { playlistRecoveryCases } from "./playlist-recovery.cases.js";

// Runs with: npm run test:quota:integration (needs compose.quota.yml).
const mongoUrl = process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27029";

describe.skipIf(process.env.RUN_QUOTA_INTEGRATION !== "1")("playlist recovery with real MongoDB", { timeout: 20_000 }, () => {
  const openDatabase = () => {
    const database = `playlist_tests_${randomUUID().slice(0, 8)}`;
    const stores: MongoPlaylistStore[] = [];
    return {
      database,
      open: () => { const store = new MongoPlaylistStore({ mongoUrl, database }); stores.push(store); return store; },
      close: async () => {
        await Promise.allSettled(stores.map((s) => s.close()));
        const client = new MongoClient(mongoUrl);
        try { await client.db(database).dropDatabase(); } finally { await client.close(); }
      },
    };
  };
  playlistRecoveryCases(openDatabase);

  it("creates the unique creation-key index and the expiry indexes", async () => {
    const db = openDatabase();
    const client = new MongoClient(mongoUrl);
    try {
      await db.open().latestRevision("UCme", "prop_none");
      const indexes = (name: string) => client.db(db.database).collection(name).indexes();
      expect(await indexes("playlist_operations")).toContainEqual(expect.objectContaining({ key: { channel_id: 1, idempotency_key: 1 }, unique: true }));
      for (const name of ["playlist_proposals", "playlist_approvals", "playlist_operations"]) {
        expect(await indexes(name)).toContainEqual(expect.objectContaining({ key: { purge_at: 1 }, expireAfterSeconds: 0 }));
      }
    } finally { await client.close(); await db.close(); }
  });
});
