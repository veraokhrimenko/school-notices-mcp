import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { UserFacingError } from "../types.js";

// stdout is the MCP channel: everything else must go to stderr.
export const log = (message: string) => console.error(`[school-notices] ${message}`);

/** Runs a tool body and turns failures into an MCP error result the model can read. */
export async function run(body: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await body();
  } catch (error) {
    const message = error instanceof UserFacingError ? error.message : `Unexpected error: ${(error as Error).message}`;
    log(message);
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}
