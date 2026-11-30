import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { NoticeService } from "../service.js";
import { run } from "./shared.js";

/** check_and_notify: translate new announcements and unread messages and send them to Telegram. */
export function registerCheckAndNotify(server: McpServer, service: NoticeService): void {
  server.registerTool(
    "check_and_notify",
    {
      title: "Send new announcements and unread messages to Telegram",
      description:
        "Translates into Ukrainian and sends to the parent's Telegram chat, oldest first: recent announcements not sent yet (from the last max_age_days days, default today and yesterday) and every message that is unread in Librus and not sent yet. When the child's class is configured, items meant only for other classes are left out (a message is judged by its subject, before it is opened). Each item is marked as sent. Sending a message opens it, so Librus then shows it as read. With dry_run it only returns the texts it would send (unread messages are still opened, and are kept for the next real run).",
      inputSchema: {
        dry_run: z
          .boolean()
          .default(false)
          .describe("Prepare and return the texts without sending them or marking them as sent"),
        max: z.number().int().min(1).max(50).default(10).describe("Maximum number of items to process in this run"),
        max_age_days: z
          .number()
          .int()
          .min(0)
          .max(3650)
          .optional()
          .describe("Only send announcements published at most this many days ago: 0 = today, 1 = today and yesterday. Defaults to NOTIFY_MAX_AGE_DAYS (1). Messages are not limited by date"),
        include_messages: z.boolean().default(true).describe("Also send unread messages (Wiadomości)"),
        class_filter: z
          .boolean()
          .default(true)
          .describe("Leave out items meant only for other classes than the child's (CHILD_CLASS); has no effect when no class is configured"),
      },
      outputSchema: {
        dry_run: z.boolean(),
        new_count: z.number(),
        new_announcements: z.number(),
        new_messages: z.number(),
        skipped_old: z.number(),
        skipped_other_classes: z.array(z.object({ id: z.string(), title: z.string(), audience: z.string() })),
        sent: z.array(z.string()),
        remaining: z.number(),
        messages: z.array(z.object({ id: z.string(), text: z.string() })),
        errors: z.array(z.object({ id: z.string(), title: z.string(), error: z.string() })),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    ({ dry_run, max, max_age_days, include_messages, class_filter }) =>
      run(async () => {
        const result = await service.checkAndNotify({
          dryRun: dry_run,
          max,
          maxAgeDays: max_age_days,
          includeMessages: include_messages,
          classFilter: class_filter,
        });
        const found = `${result.new_count} new (${result.new_announcements} announcements, ${result.new_messages} messages)`;
        const lines = [
          result.dry_run
            ? `Dry run: prepared ${result.messages.length} of ${found}; nothing was sent.`
            : `Sent to Telegram: ${result.sent.length} of ${found}.`,
        ];
        if (result.remaining > 0) lines.push(`Left for the next run: ${result.remaining}.`);
        if (result.skipped_old > 0) lines.push(`Announcements skipped as too old: ${result.skipped_old}.`);
        if (result.skipped_other_classes.length > 0) {
          lines.push(`Left out as meant for other classes: ${result.skipped_other_classes.length}.`);
          for (const s of result.skipped_other_classes) lines.push(`  - ${s.title} (${s.audience})`);
        }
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
