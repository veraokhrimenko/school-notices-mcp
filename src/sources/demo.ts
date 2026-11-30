import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type MessageListItem, type Notice, type NoticeSource, UserFacingError } from "../types.js";
import { noticeId } from "./librus-parser.js";

const DemoNoticesSchema = z.array(
  z.object({
    id: z.string().optional(),
    title: z.string(),
    author: z.string(),
    date: z.string(),
    content: z.string(),
  }),
);

const DemoMessagesSchema = z.array(
  z.object({
    id: z.string().regex(/^msg-\d+$/),
    sender: z.string(),
    subject: z.string(),
    date: z.string(),
    unread: z.boolean(),
    hasAttachment: z.boolean().default(false),
    content: z.string(),
  }),
);

async function readJson<T>(file: string, schema: z.ZodType<T>, what: string): Promise<T> {
  let raw: string;
  try {
    raw = await readFile(file, "utf8");
  } catch {
    throw new UserFacingError(`Demo ${what} file not found: ${file}`);
  }
  const parsed = schema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new UserFacingError(`Demo file ${file} has an invalid format: ${parsed.error.issues[0]?.message}`);
  }
  return parsed.data;
}

/**
 * Reads announcements and messages from JSON files, so the server can be tried without a
 * Librus account. Opening a demo message marks it as read in memory, like Librus does.
 */
export class DemoSource implements NoticeSource {
  readonly name = "demo";
  private openedIds = new Set<string>();

  constructor(
    private readonly file: string,
    private readonly messagesFile?: string,
  ) {}

  async fetchNotices(): Promise<Notice[]> {
    const notices = await readJson(this.file, DemoNoticesSchema, "announcements");
    return notices.map((n) => ({ ...n, id: n.id ?? noticeId(n.title, n.date, n.author) }));
  }

  private async messages() {
    if (!this.messagesFile) return [];
    return readJson(this.messagesFile, DemoMessagesSchema, "messages");
  }

  async listMessages(): Promise<MessageListItem[]> {
    return (await this.messages()).map(({ content: _content, ...m }) => ({
      ...m,
      unread: m.unread && !this.openedIds.has(m.id),
    }));
  }

  async getMessage(id: string): Promise<Notice> {
    const m = (await this.messages()).find((x) => x.id === id);
    if (!m) throw new UserFacingError(`Message "${id}" not found. Call list_messages first to get the current ids.`);
    this.openedIds.add(id);
    return { id: m.id, kind: "message", title: m.subject, author: m.sender, date: m.date, content: m.content, hasAttachment: m.hasAttachment };
  }
}
