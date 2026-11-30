import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

const MessageSchema = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  date: z.string(),
  content: z.string(),
});

const TranslationSchema = z.object({ title: z.string(), content: z.string(), summary: z.string() });

/** get_message: one received message in full, with its Ukrainian translation and summary. */
export function registerGetMessage(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "get_message",
    {
      title: "Message with translation",
      description:
        "Opens one received message and returns its full text in Polish and, unless translate is false, its Ukrainian translation with a one-line summary of what the parent needs to do. Opening a message marks it as read in Librus, as opening it in the browser does.",
      inputSchema: {
        id: z.string().describe("Message id from list_messages, e.g. msg-7500000"),
        translate: z.boolean().default(true).describe("Translate into Ukrainian with Claude"),
      },
      outputSchema: { message: MessageSchema, translation: TranslationSchema.nullable() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ id, translate }) =>
      run(async () => {
        const { message, translation } = await service.getMessage(id, { translate });
        const parts = [];
        if (translation) {
          parts.push(
            `# ${translation.title}`,
            `${message.date} · ${message.author}`,
            "",
            `Summary: ${translation.summary}`,
            "",
            translation.content,
            "",
            "---",
            "",
          );
        }
        parts.push(`Original (PL): ${message.title}`, `${message.date} · ${message.author}`, "", message.content);
        const { id: msgId, title, author, date, content } = message;
        return {
          content: [{ type: "text", text: parts.join("\n") }],
          structuredContent: { message: { id: msgId, title, author, date, content }, translation },
        };
      }),
  );
}
