import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** Project root: one level above this file, both for src/ (tsx) and dist/ (built). */
export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

const EnvSchema = z.object({
  NOTICES_SOURCE: z.enum(["librus", "demo"]).optional(),
  LIBRUS_LOGIN: z.string().optional(),
  LIBRUS_PASSWORD: z.string().optional(),
  DEMO_NOTICES_FILE: z.string().optional(),
  DEMO_MESSAGES_FILE: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  CLAUDE_MODEL: z.string().default("claude-opus-5-5"),
  CLAUDE_EFFORT: z.enum(EFFORTS).default("low"),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_CHAT_ID: z.string().optional(),
  STATE_FILE: z.string().optional(),
  CHILD_CLASS: z
    .string()
    .regex(/^\d{1,2}\s*[a-zA-Z]?$/, "expected a class such as 1 or 1b")
    .optional(),
  NOTIFY_MAX_AGE_DAYS: z
    .string()
    .regex(/^(\d+|all)$/, "expected a whole number of days or 'all'")
    .default("1"),
});

export interface Config {
  source:
    | { type: "librus"; login: string; password: string }
    | { type: "demo"; file: string; messagesFile: string };
  claude: { apiKeyPresent: boolean; model: string; effort: (typeof EFFORTS)[number] };
  telegram: { botToken: string; chatId: string } | null;
  /** Send only notices from the last N days (0 = today, 1 = today and yesterday); undefined = no limit. */
  notify: { maxAgeDays: number | undefined };
  /** Send only items that concern this class (e.g. "1" or "1b"); undefined = send everything. */
  childClass: string | undefined;
  stateFile: string;
}

/** Empty strings in .env mean "not set". */
function blankToUndefined(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(env).map(([key, value]) => [key, value?.trim() ? value.trim() : undefined]),
  );
}

function resolveFromRoot(p: string): string {
  return path.isAbsolute(p) ? p : path.resolve(PROJECT_ROOT, p);
}

/**
 * Loads <project>/.env (if present) and builds the config.
 * Variables already set in the environment (e.g. from the MCP client's "env" block) win over .env.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, envFile = path.join(PROJECT_ROOT, ".env")): Config {
  if (env === process.env && existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }

  const parsed = EnvSchema.safeParse(blankToUndefined(env));
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${problems}`);
  }
  const e = parsed.data;

  const hasLibrusCredentials = Boolean(e.LIBRUS_LOGIN && e.LIBRUS_PASSWORD);
  const sourceType = e.NOTICES_SOURCE ?? (hasLibrusCredentials ? "librus" : "demo");

  let source: Config["source"];
  if (sourceType === "librus") {
    if (!e.LIBRUS_LOGIN || !e.LIBRUS_PASSWORD) {
      throw new Error("NOTICES_SOURCE=librus requires LIBRUS_LOGIN and LIBRUS_PASSWORD");
    }
    source = { type: "librus", login: e.LIBRUS_LOGIN, password: e.LIBRUS_PASSWORD };
  } else {
    source = {
      type: "demo",
      file: resolveFromRoot(e.DEMO_NOTICES_FILE ?? "fixtures/demo-notices.json"),
      messagesFile: resolveFromRoot(e.DEMO_MESSAGES_FILE ?? "fixtures/demo-messages.json"),
    };
  }

  if (Boolean(e.TELEGRAM_BOT_TOKEN) !== Boolean(e.TELEGRAM_CHAT_ID)) {
    throw new Error("Set both TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID, or neither");
  }

  return {
    source,
    claude: { apiKeyPresent: Boolean(e.ANTHROPIC_API_KEY), model: e.CLAUDE_MODEL, effort: e.CLAUDE_EFFORT },
    telegram:
      e.TELEGRAM_BOT_TOKEN && e.TELEGRAM_CHAT_ID
        ? { botToken: e.TELEGRAM_BOT_TOKEN, chatId: e.TELEGRAM_CHAT_ID }
        : null,
    notify: { maxAgeDays: e.NOTIFY_MAX_AGE_DAYS === "all" ? undefined : Number(e.NOTIFY_MAX_AGE_DAYS) },
    childClass: e.CHILD_CLASS?.replace(/\s+/g, "").toLowerCase(),
    stateFile: resolveFromRoot(e.STATE_FILE ?? "data/state.json"),
  };
}
