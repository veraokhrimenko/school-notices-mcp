import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

const NoticeListItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  date: z.string(),
  is_new: z.boolean(),
});

/** list_notices: the latest announcements, newest first, flagged new / already sent. */
export function registerListNotices(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "list_notices",
    {
      title: "School announcements",
      description:
        "Returns the latest school announcements from the e-register (titles in the original Polish), newest first, with their ids and whether each one is new (not yet sent to Telegram).",
      inputSchema: {
        limit: z.number().int().min(1).max(50).default(10).describe("How many announcements to return"),
        only_new: z.boolean().default(false).describe("Return only announcements not yet sent to Telegram"),
      },
      outputSchema: { source: z.string(), notices: z.array(NoticeListItemSchema) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ limit, only_new }) =>
      run(async () => {
        const notices = await service.listNotices({ limit, onlyNew: only_new });
        const text = notices.length
          ? notices.map((n) => `${n.is_new ? "🆕" : "  "} [${n.id}] ${n.date} — ${n.title} (${n.author})`).join("\n")
          : only_new
            ? "No new announcements."
            : "No announcements found.";
        return { content: [{ type: "text", text }], structuredContent: { source: service.sourceName, notices } };
      }),
  );
}
