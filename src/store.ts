import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Translation } from "./types.js";

interface StateData {
  version: 1;
  /** Notice id -> ISO time it was sent to the parent. */
  sent: Record<string, string>;
  /** Notice id -> cached translation, so a notice is translated (and paid for) once. */
  translations: Record<string, Translation & { model: string; translatedAt: string }>;
}

const empty = (): StateData => ({ version: 1, sent: {}, translations: {} });

/**
 * Small JSON file that remembers which notices were already sent and their translations.
 * Writes go to a temporary file first and are renamed into place, so a crash never leaves
 * a half-written state file.
 */
export class StateStore {
  private data: StateData = empty();

  constructor(private readonly file: string) {}

  /** Re-reads the file; the MCP server and the scheduled CLI may both update it. */
  async reload(): Promise<void> {
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as Partial<StateData>;
      this.data = { version: 1, sent: parsed.sent ?? {}, translations: parsed.translations ?? {} };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.data = empty();
        return;
      }
      throw new Error(`Cannot read state file ${this.file}: ${(error as Error).message}`);
    }
  }

  async save(): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(this.data, null, 2)}\n`, "utf8");
    await rename(tmp, this.file);
  }

  isSent(id: string): boolean {
    return id in this.data.sent;
  }

  markSent(id: string, at = new Date()): void {
    this.data.sent[id] = at.toISOString();
  }

  getTranslation(id: string): Translation | undefined {
    const cached = this.data.translations[id];
    return cached ? { title: cached.title, content: cached.content, summary: cached.summary } : undefined;
  }

  setTranslation(id: string, translation: Translation, model: string, at = new Date()): void {
    this.data.translations[id] = { ...translation, model, translatedAt: at.toISOString() };
  }
}
