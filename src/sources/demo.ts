import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type Notice, type NoticeSource, UserFacingError } from "../types.js";
import { noticeId } from "./librus-parser.js";

const DemoFileSchema = z.array(
  z.object({
    id: z.string().optional(),
    title: z.string(),
    author: z.string(),
    date: z.string(),
    content: z.string(),
  }),
);

/** Reads notices from a JSON file, so the server can be tried without a Librus account. */
export class DemoSource implements NoticeSource {
  readonly name = "demo";

  constructor(private readonly file: string) {}

  async fetchNotices(): Promise<Notice[]> {
    let raw: string;
    try {
      raw = await readFile(this.file, "utf8");
    } catch {
      throw new UserFacingError(`Demo announcements file not found: ${this.file}`);
    }
    const parsed = DemoFileSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new UserFacingError(`Demo file ${this.file} has an invalid format: ${parsed.error.issues[0]?.message}`);
    }
    return parsed.data.map((n) => ({ ...n, id: n.id ?? noticeId(n.title, n.date, n.author) }));
  }
}
