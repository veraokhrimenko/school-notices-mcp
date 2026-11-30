import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

const MessageListItemSchema = z.object({
  id: z.string(),
  sender: z.string(),
  subject: z.string(),
  date: z.string(),
  unread: z.boolean(),
  has_attachment: z.boolean(),
  is_new: z.boolean(),
});

/** list_messages: received messages (Wiadomości), newest first, without opening them. */
export function registerListMessages(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "list_messages",
    {
      title: "Received messages",
      description:
        "Returns received messages from teachers and the school (Wiadomości), newest first: id, sender, subject (in Polish), date, whether the message is unread in Librus and whether it was already sent to Telegram. Does not open the messages, so their read status in Librus does not change.",
      inputSchema: {
        limit: z.number().int().min(1).max(100).default(20).describe("How many messages to return"),
        only_unread: z.boolean().default(false).describe("Return only messages that are unread in Librus"),
      },
      outputSchema: { messages: z.array(MessageListItemSchema) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ limit, only_unread }) =>
      run(async () => {
        const messages = (await service.listMessages({ limit, onlyUnread: only_unread })).map(
          ({ hasAttachment, ...m }) => ({ ...m, has_attachment: hasAttachment }),
        );
        const text = messages.length
          ? messages
              .map((m) => `${m.unread ? "●" : " "} [${m.id}] ${m.date} — ${m.subject} (${m.sender})${m.has_attachment ? " 📎" : ""}`)
              .join("\n")
          : only_unread
            ? "No unread messages."
            : "No messages found.";
        return { content: [{ type: "text", text }], structuredContent: { messages } };
      }),
  );
}
