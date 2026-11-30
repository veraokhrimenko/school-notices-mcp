import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

/** mark_all_as_sent: treat everything published so far as delivered, so only future notices are sent. */
export function registerMarkAllAsSent(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "mark_all_as_sent",
    {
      title: "Mark all as sent",
      description:
        "Marks every announcement and every received message currently on the portal as already sent (messages are not opened), so check_and_notify delivers only what arrives from now on.",
      inputSchema: {},
      outputSchema: { marked: z.number() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    () =>
      run(async () => {
        const marked = await service.markAllAsSent();
        return {
          content: [{ type: "text", text: `Marked as sent: ${marked}.` }],
          structuredContent: { marked },
        };
      }),
  );
}
