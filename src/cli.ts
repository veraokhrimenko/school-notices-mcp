#!/usr/bin/env node
/**
 * Command line entry for scheduled runs (cron / launchd), without an MCP client:
 *
 *   school-notices check [--dry-run] [--max N] [--days N|all] [--no-messages]
 *       translate and send to Telegram: recent unsent announcements (--days: 0 = today,
 *       1 = today and yesterday; default NOTIFY_MAX_AGE_DAYS) and unread messages
 *   school-notices list [--new] [--limit N]          print announcements
 *   school-notices messages [--unread] [--limit N]   print received messages (does not open them)
 *   school-notices init                              mark everything currently published as sent
 */
import { parseArgs } from "node:util";
import { createService } from "./app.js";
import { loadConfig } from "./config.js";
import { UserFacingError } from "./types.js";

const USAGE =
  "Use: check [--dry-run] [--max N] [--days N|all] [--no-messages] | list [--new] [--limit N] | messages [--unread] [--limit N] | init";

async function main(): Promise<number> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      "dry-run": { type: "boolean", default: false },
      messages: { type: "boolean", default: true },
      new: { type: "boolean", default: false },
      unread: { type: "boolean", default: false },
      max: { type: "string" },
      limit: { type: "string" },
      days: { type: "string" },
    },
  });
  const command = positionals[0] ?? "check";
  const service = createService(loadConfig());
  const stamp = new Date().toISOString();

  switch (command) {
    case "check": {
      const days = values.days;
      if (days !== undefined && !/^(\d+|all)$/.test(days)) {
        console.error(`--days expects a whole number of days or "all", got "${days}"`);
        return 2;
      }
      const result = await service.checkAndNotify({
        dryRun: values["dry-run"],
        max: values.max ? Number(values.max) : undefined,
        maxAgeDays: days === undefined ? undefined : days === "all" ? null : Number(days),
        includeMessages: values.messages,
      });
      if (result.dry_run) {
        for (const m of result.messages) console.log(`${m.text}\n${"─".repeat(40)}`);
      }
      console.log(
        `${stamp} new=${result.new_count} (announcements=${result.new_announcements} messages=${result.new_messages}) ` +
          `sent=${result.sent.length} remaining=${result.remaining} skipped_old=${result.skipped_old} errors=${result.errors.length}` +
          (result.dry_run ? " (dry run)" : ""),
      );
      for (const e of result.errors) console.error(`  ${e.title}: ${e.error}`);
      return result.errors.length > 0 ? 1 : 0;
    }
    case "list": {
      const notices = await service.listNotices({
        onlyNew: values.new,
        limit: values.limit ? Number(values.limit) : 20,
      });
      for (const n of notices) console.log(`${n.is_new ? "NEW" : "   "} ${n.id}  ${n.date}  ${n.title} (${n.author})`);
      if (notices.length === 0) console.log("No announcements.");
      return 0;
    }
    case "messages": {
      const messages = await service.listMessages({
        onlyUnread: values.unread,
        limit: values.limit ? Number(values.limit) : 20,
      });
      for (const m of messages) {
        console.log(`${m.unread ? "UNREAD" : "      "} ${m.id}  ${m.date}  ${m.subject} (${m.sender})${m.hasAttachment ? " [attachment]" : ""}`);
      }
      if (messages.length === 0) console.log(values.unread ? "No unread messages." : "No messages.");
      return 0;
    }
    case "init": {
      const marked = await service.markAllAsSent();
      console.log(`${stamp} marked ${marked} existing announcements and messages as sent`);
      return 0;
    }
    default:
      console.error(`Unknown command "${command}". ${USAGE}`);
      return 2;
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error instanceof UserFacingError ? error.message : error);
    process.exit(1);
  },
);
