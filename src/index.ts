#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createService } from "./app.js";
import { loadConfig } from "./config.js";
import { buildServer, log } from "./server.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const service = createService(config);
  const server = buildServer(service);
  await server.connect(new StdioServerTransport());
  log(
    `running on stdio; source=${service.sourceName}, telegram=${service.notifierName ?? "off"}, translation=${
      config.claude.apiKeyPresent ? config.claude.model : "off"
    }`,
  );
}

main().catch((error) => {
  log(`fatal: ${(error as Error).message}`);
  process.exit(1);
});
