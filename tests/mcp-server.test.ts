import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { FakeNotifier, makeService, notice } from "./helpers.js";

type ToolResult = { isError?: boolean; content: { type: string; text: string }[]; structuredContent?: any };

let client: Client;

async function connect(options: Parameters<typeof makeService>[1] = {}) {
  const ctx = await makeService([notice("a", "2026-11-24", "Zebranie"), notice("b", "2026-11-28", "Dzień wolny")], options);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await buildServer(ctx.service).connect(serverTransport);
  client = new Client({ name: "test-client", version: "1.0.0" });
  await client.connect(clientTransport);
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args }) as Promise<ToolResult>;
  return { ...ctx, call };
}

afterEach(async () => {
  await client?.close();
});

describe("MCP server", () => {
  it("exposes the four tools with descriptions and schemas", async () => {
    await connect();
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual(["check_and_notify", "get_notice", "list_notices", "mark_all_as_sent"]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(30);
      expect(tool.outputSchema).toBeDefined();
    }
    expect(tools.find((t) => t.name === "list_notices")?.annotations?.readOnlyHint).toBe(true);
  });

  it("list_notices returns text and structured content", async () => {
    const { call } = await connect();
    const result = await call("list_notices", { limit: 5 });

    expect(result.isError).toBeFalsy();
    expect(result.structuredContent.notices.map((n: { id: string }) => n.id)).toEqual(["b", "a"]);
    expect(result.content[0]!.text).toContain("[a] 2026-11-24 — Zebranie");
  });

  it("get_notice returns the Ukrainian translation and the original", async () => {
    const { call } = await connect();
    const result = await call("get_notice", { id: "a" });

    expect(result.structuredContent.translation.title).toBe("UK: Zebranie");
    expect(result.content[0]!.text).toContain("Summary: Action: a");
    expect(result.content[0]!.text).toContain("Original (PL): Zebranie");
  });

  it("check_and_notify sends to Telegram and reports what it did", async () => {
    const { call, notifier } = await connect();
    const result = await call("check_and_notify", {});

    expect(result.structuredContent).toMatchObject({ new_count: 2, sent: ["a", "b"] });
    expect(result.content[0]!.text).toContain("Sent to Telegram: 2 of 2");
    expect((notifier as FakeNotifier).sent).toHaveLength(2);
  });

  it("returns a tool error (not a crash) for bad input from the model", async () => {
    const { call } = await connect();
    const result = await call("get_notice", { id: "missing" });

    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("not found");
  });

  it("validates arguments against the input schema", async () => {
    const { call } = await connect();
    const result = await call("list_notices", { limit: 500 });
    expect(result.isError).toBe(true);
  });
});
