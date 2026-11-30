import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.js";
import { FakeNotifier, makeService, message, notice } from "./helpers.js";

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
  it("exposes the six tools with descriptions and schemas", async () => {
    await connect();
    const { tools } = await client.listTools();

    expect(tools.map((t) => t.name).sort()).toEqual([
      "check_and_notify",
      "get_message",
      "get_notice",
      "list_messages",
      "list_notices",
      "mark_all_as_sent",
    ]);
    for (const tool of tools) {
      expect(tool.description?.length).toBeGreaterThan(30);
      expect(tool.outputSchema).toBeDefined();
    }
    expect(tools.find((t) => t.name === "list_notices")?.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === "list_messages")?.annotations?.readOnlyHint).toBe(true);
    // Opening a message marks it as read in Librus, so get_message is not read-only.
    expect(tools.find((t) => t.name === "get_message")?.annotations?.readOnlyHint).toBe(false);
  });

  it("list_messages shows unread messages without opening them; get_message opens and translates one", async () => {
    const { call, source } = await connect({ messages: [message(7, "2026-11-30 12:20:32"), message(6, "2026-11-29 08:00:00", false, true)] });

    const list = await call("list_messages", { only_unread: true });
    expect(list.structuredContent.messages).toEqual([
      expect.objectContaining({ id: "msg-7", unread: true, has_attachment: false, is_new: true }),
    ]);
    expect(list.content[0]!.text).toContain("[msg-7] 2026-11-30 12:20:32 — Wiadomość 7");
    expect(source.opened).toEqual([]);

    const one = await call("get_message", { id: "msg-7" });
    expect(one.structuredContent.translation.title).toBe("UK: Wiadomość 7");
    expect(one.content[0]!.text).toContain("Original (PL): Wiadomość 7");
    expect(source.opened).toEqual(["msg-7"]);
  });

  it("check_and_notify sends unread messages together with announcements", async () => {
    const { call } = await connect({ messages: [message(7, "2026-11-30 12:20:32")] });
    const result = await call("check_and_notify", {});

    expect(result.structuredContent).toMatchObject({ new_announcements: 2, new_messages: 1, sent: ["a", "b", "msg-7"] });
    expect(result.content[0]!.text).toContain("Sent to Telegram: 3 of 3 new (2 announcements, 1 messages)");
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
    expect(result.content[0]!.text).toContain("Sent to Telegram: 2 of 2 new");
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
