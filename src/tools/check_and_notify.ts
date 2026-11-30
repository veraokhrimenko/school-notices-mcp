import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

/** check_and_notify: translate the announcements not sent yet and send them to Telegram. */
export function registerCheckAndNotify(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "check_and_notify",
    {
      title: "Send new announcements to Telegram",
      description:
        "Finds announcements that were not sent yet, translates them into Ukrainian and sends each one to the parent's Telegram chat (oldest first), then marks them as sent. With dry_run it only returns the messages it would send.",
      inputSchema: {
        dry_run: z
          .boolean()
          .default(false)
          .describe("Prepare and return the messages without sending them or marking them as sent"),
        max: z.number().int().min(1).max(50).default(10).describe("Maximum number of announcements to process in this run"),
      },
      outputSchema: {
        dry_run: z.boolean(),
        new_count: z.number(),
        sent: z.array(z.string()),
        remaining: z.number(),
        messages: z.array(z.object({ id: z.string(), text: z.string() })),
        errors: z.array(z.object({ id: z.string(), title: z.string(), error: z.string() })),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ dry_run, max }) =>
      run(async () => {
        const result = await service.checkAndNotify({ dryRun: dry_run, max });
        const lines = [
          result.dry_run
            ? `Dry run: prepared ${result.messages.length} of ${result.new_count} new announcements (nothing was sent).`
            : `Sent to Telegram: ${result.sent.length} of ${result.new_count} new announcements.`,
        ];
        if (result.remaining > 0) lines.push(`Left for the next run: ${result.remaining}.`);
        for (const e of result.errors) lines.push(`Error for "${e.title}": ${e.error}`);
        if (result.dry_run) for (const m of result.messages) lines.push("", m.text);
        return {
          content: [{ type: "text", text: lines.join("\n") }],
          structuredContent: { ...result },
          isError: result.errors.length > 0 && result.messages.length === 0,
        };
      }),
  );
}
