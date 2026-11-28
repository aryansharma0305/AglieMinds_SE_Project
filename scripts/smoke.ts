/**
 * Smoke test: spawns the MCP server over stdio, lists tools, and calls find_similar_videos.
 * Usage: npm run smoke   (requires `npm run db:up`; uses the fixture provider unless YOUTUBE_PROVIDER=live)
 *        npm run smoke -- <video_ref>
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const videoRef = process.argv[2] ?? "vid008AAAAA";
const transport = new StdioClientTransport({
  command: "npx",
  args: ["tsx", "src/index.ts"],
  env: { ...process.env, YOUTUBE_PROVIDER: process.env.YOUTUBE_PROVIDER ?? "fixture", LOG_LEVEL: "warn" } as Record<string, string>,
  stderr: "inherit",
});
const client = new Client({ name: "smoke", version: "0.0.1" });
await client.connect(transport);

const tools = (await client.listTools()).tools;
console.log("tools:", tools.map((t) => t.name));

const call = async (args: Record<string, unknown>) => {
  const r = await client.callTool({ name: "find_similar_videos", arguments: args });
  console.log(`\n--- find_similar_videos ${JSON.stringify(args)}${r.isError ? " [isError]" : ""}`);
  console.log((r.content as { text: string }[])[0]?.text);
};

await call({ video_ref: videoRef, limit: 5, language: "en" });
await call({ video_ref: "https://evil.example.com/watch?v=vid001AAAAA" }); // rejected: not a YouTube host
await client.close();
