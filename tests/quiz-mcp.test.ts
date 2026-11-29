import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { buildServer } from "../src/mcp/server.js";
import { FixtureProvider } from "../src/providers/fixtureProvider.js";
import { CatalogService } from "../src/services/catalog.js";
import { DiscoveryService } from "../src/services/discovery.js";
import { QuizService } from "../src/services/quiz.js";
import type { Scorer } from "../src/worker/scoringClient.js";

const FIXTURE = JSON.parse(readFileSync("fixtures/quiz/python-basics.json", "utf8"));
const provider = new FixtureProvider("fixtures/youtube.json");
const unusedScorer = { version: null, ready: () => true, rank: async () => [], keywords: async () => [] } as Scorer;
const quiz = new QuizService(provider, { currentChannelId: async () => null });
const server = buildServer(new DiscoveryService(new CatalogService(provider), unusedScorer, 1), undefined, undefined, undefined, { quiz, quizSession: "mcp-test-session" });
const client = new Client({ name: "fr11-test", version: "1" });
const body = (r: unknown) => JSON.parse(((r as CallToolResult).content[0] as { text: string }).text);
const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }) as Promise<CallToolResult>;

beforeAll(async () => {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
});
afterAll(async () => { await client.close(); await server.close(); });

describe("FR-11 through MCP", () => {
  let materialId = "";

  it("lists the three quiz tools with strict schemas", async () => {
    const tools = (await client.listTools()).tools;
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of ["prepare_quiz", "validate_quiz", "delete_quiz"]) expect(byName[name]?.inputSchema.additionalProperties).toBe(false);
    expect(byName.delete_quiz!.annotations?.destructiveHint).toBe(true);
    expect(byName.prepare_quiz!.description).toMatch(/no captions are fetched/);
  });

  it("prepares material and validates the 10-question fixture", async () => {
    const prepared = body(await call("prepare_quiz", { source: FIXTURE.source, materials: FIXTURE.materials, question_count: 10 }));
    expect(prepared.status).toBe("ok");
    materialId = prepared.data.material_id;
    expect(prepared.warnings.join(" ")).toMatch(/belongs to this MCP session/);
    const valid = body(await call("validate_quiz", { material_id: materialId, questions: FIXTURE.questions }));
    expect(valid).toMatchObject({ status: "ok", schema_version: "1.0" });
    expect(valid.data.answer_key).toHaveLength(10);
  });

  it("returns an error result with field-level details for an invalid draft", async () => {
    const qs = structuredClone(FIXTURE.questions);
    qs[0].sources[0].excerpt = "This sentence was never in the transcript.";
    const r = await call("validate_quiz", { material_id: materialId, questions: qs });
    expect(r.isError).toBe(true);
    const e = body(r).error;
    expect(e.code).toBe("QUIZ_INVALID");
    expect(e.details.errors).toEqual([expect.objectContaining({ path: "questions[0].sources[0].excerpt", code: "not_found" })]);
    expect(body(r).data).toBeNull();
  });

  it("rejects unknown fields such as a model-supplied 'verified' flag", async () => {
    expect((await call("validate_quiz", { material_id: materialId, questions: FIXTURE.questions, verified: true })).isError).toBe(true);
  });

  it("deletes the material, after which it cannot be used", async () => {
    expect(body(await call("delete_quiz", { material_id: materialId })).data.deleted).toBe(true);
    expect(body(await call("validate_quiz", { material_id: materialId, questions: FIXTURE.questions })).error.code).toBe("NOT_FOUND");
  });
});
