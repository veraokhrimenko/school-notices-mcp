import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

const NoticeSchema = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string(),
  date: z.string(),
  content: z.string(),
});

const TranslationSchema = z.object({ title: z.string(), content: z.string(), summary: z.string() });

/** get_notice: one announcement in full, with its Ukrainian translation and summary. */
export function registerGetNotice(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "get_notice",
    {
      title: "Announcement with translation",
      description:
        "Returns the full text of one announcement in the original Polish and, unless translate is false, its Ukrainian translation with a one-line summary of what the parent needs to do. Translations are cached.",
      inputSchema: {
        id: z.string().describe("Announcement id from list_notices"),
        translate: z.boolean().default(true).describe("Translate into Ukrainian with Claude"),
      },
      outputSchema: { notice: NoticeSchema, translation: TranslationSchema.nullable() },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    ({ id, translate }) =>
      run(async () => {
        const { notice, translation } = await service.getNotice(id, { translate });
        const parts = [];
        if (translation) {
          parts.push(
            `# ${translation.title}`,
            `${notice.date} · ${notice.author}`,
            "",
            `Summary: ${translation.summary}`,
            "",
            translation.content,
            "",
            "---",
            "",
          );
        }
        parts.push(`Original (PL): ${notice.title}`, `${notice.date} · ${notice.author}`, "", notice.content);
        return { content: [{ type: "text", text: parts.join("\n") }], structuredContent: { notice, translation } };
      }),
  );
}
