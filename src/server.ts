import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { NoticeService } from "./service.js";
import { registerCheckAndNotify } from "./tools/check_and_notify.js";
import { registerGetNotice } from "./tools/get_notice.js";
import { registerListNotices } from "./tools/list_notices.js";
import { registerMarkAllAsSent } from "./tools/mark_all_as_sent.js";

export { log } from "./tools/shared.js";

/** Creates the MCP server with all four tools; each tool lives in src/tools/<tool_name>.ts. */
export function buildServer(service: NoticeService): McpServer {
  const server = new McpServer(
    { name: "school-notices", version: "0.1.0" },
    {
      instructions:
        "School announcements from a Polish e-register (source: " +
        service.sourceName +
        "). The originals are in Polish. list_notices lists them, get_notice returns the full text with a Ukrainian translation, " +
        "check_and_notify translates new announcements and sends them to Telegram. Answer the user in the language they write in.",
    },
  );

  registerListNotices(server, service);
  registerGetNotice(server, service);
  registerCheckAndNotify(server, service);
  registerMarkAllAsSent(server, service);

  return server;
}
