import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { NoticeService } from "./service.js";
import { registerCheckAndNotify } from "./tools/check_and_notify.js";
import { registerGetMessage } from "./tools/get_message.js";
import { registerGetNotice } from "./tools/get_notice.js";
import { registerListMessages } from "./tools/list_messages.js";
import { registerListNotices } from "./tools/list_notices.js";
import { registerMarkAllAsSent } from "./tools/mark_all_as_sent.js";

export { log } from "./tools/shared.js";

/** Creates the MCP server with all its tools; each tool lives in src/tools/<tool_name>.ts. */
export function buildServer(service: NoticeService): McpServer {
  const server = new McpServer(
    { name: "school-notices", version: "0.2.0" },
    {
      instructions:
        "School announcements and messages from teachers in a Polish e-register (source: " +
        service.sourceName +
        "). The originals are in Polish. list_notices and get_notice cover announcements; list_messages and get_message cover " +
        "received messages (get_message marks a message as read in Librus). check_and_notify translates new announcements and " +
        "unread messages and sends them to Telegram. Answer the user in the language they write in.",
    },
  );

  registerListNotices(server, service);
  registerGetNotice(server, service);
  registerListMessages(server, service);
  registerGetMessage(server, service);
  registerCheckAndNotify(server, service);
  registerMarkAllAsSent(server, service);

  return server;
}
