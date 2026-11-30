import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NoticeService } from "../src/service.js";
import { StateStore } from "../src/store.js";
import type { Notice, NoticeSource, Notifier, Translation, Translator } from "../src/types.js";

export const notice = (id: string, date: string, title = `Ogłoszenie ${id}`): Notice => ({
  id,
  title,
  author: "Dyrekcja szkoły",
  date,
  content: `Treść ogłoszenia ${id}.`,
});

export class FakeSource implements NoticeSource {
  readonly name = "fake";
  calls = 0;
  constructor(public notices: Notice[]) {}
  async fetchNotices(): Promise<Notice[]> {
    this.calls++;
    return this.notices;
  }
}

export class FakeTranslator implements Translator {
  calls: string[] = [];
  failFor = new Set<string>();
  async translate(n: Notice): Promise<Translation> {
    this.calls.push(n.id);
    if (this.failFor.has(n.id)) throw new Error("translation failed");
    return { title: `UK: ${n.title}`, content: `UK: ${n.content}`, summary: `Action: ${n.id}` };
  }
}

export class FakeNotifier implements Notifier {
  readonly name = "fake";
  sent: string[] = [];
  async send(message: string): Promise<void> {
    this.sent.push(message);
  }
}

export async function makeService(
  notices: Notice[],
  options: { translator?: Translator | null; notifier?: Notifier | null; maxAgeDays?: number; now?: () => number } = {},
) {
  const dir = await mkdtemp(path.join(tmpdir(), "school-notices-"));
  const source = new FakeSource(notices);
  const translator = options.translator === undefined ? new FakeTranslator() : options.translator;
  const notifier = options.notifier === undefined ? new FakeNotifier() : options.notifier;
  const stateFile = path.join(dir, "state.json");
  const service = new NoticeService({
    source,
    translator,
    notifier,
    store: new StateStore(stateFile),
    model: "test-model",
    cacheTtlMs: 0,
    maxAgeDays: options.maxAgeDays,
    now: options.now,
  });
  return { service, source, translator, notifier, stateFile };
}
