import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NoticeService } from "../src/service.js";
import { StateStore } from "../src/store.js";
import type {
  MessageListItem,
  Notice,
  NoticeSource,
  Notifier,
  RelevanceChecker,
  RelevanceDecision,
  RelevanceInput,
  Translation,
  Translator,
} from "../src/types.js";

export const notice = (id: string, date: string, title = `Ogłoszenie ${id}`): Notice => ({
  id,
  title,
  author: "Dyrekcja szkoły",
  date,
  content: `Treść ogłoszenia ${id}.`,
});

export type FakeMessage = MessageListItem & { content: string };

export const message = (librusId: number, date: string, unread = true, hasAttachment = false): FakeMessage => ({
  id: `msg-${librusId}`,
  sender: "Anna Kowalska",
  subject: `Wiadomość ${librusId}`,
  date,
  unread,
  hasAttachment,
  content: `Treść wiadomości ${librusId}.`,
});

/** In-memory source. Opening a message marks it as read, as Librus does. */
export class FakeSource implements NoticeSource {
  readonly name = "fake";
  calls = 0;
  opened: string[] = [];
  failInbox = false;
  constructor(
    public notices: Notice[],
    public messages: FakeMessage[] = [],
  ) {}
  async fetchNotices(): Promise<Notice[]> {
    this.calls++;
    return this.notices;
  }
  async listMessages(): Promise<MessageListItem[]> {
    if (this.failInbox) throw new Error("inbox unavailable");
    return this.messages.map(({ content: _content, ...m }) => ({ ...m }));
  }
  async getMessage(id: string): Promise<Notice> {
    const m = this.messages.find((x) => x.id === id);
    if (!m) throw new Error(`no message ${id}`);
    this.opened.push(id);
    m.unread = false;
    return { id, kind: "message", title: m.subject, author: m.sender, date: m.date, content: m.content };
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

/** Decides by id: ids in `otherClasses` are "for other classes", everything else is relevant. */
export class FakeRelevanceChecker implements RelevanceChecker {
  calls: RelevanceInput[] = [];
  otherClasses = new Set<string>();
  failFor = new Set<string>();
  async check(item: RelevanceInput): Promise<RelevanceDecision> {
    this.calls.push(item);
    if (this.failFor.has(item.id)) throw new Error("check failed");
    return this.otherClasses.has(item.id) ? { relevant: false, audience: "grades 7-8" } : { relevant: true, audience: "whole school" };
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
  options: {
    translator?: Translator | null;
    notifier?: Notifier | null;
    maxAgeDays?: number;
    now?: () => number;
    messages?: FakeMessage[];
    relevance?: { checker: RelevanceChecker; childClass: string };
  } = {},
) {
  const dir = await mkdtemp(path.join(tmpdir(), "school-notices-"));
  const source = new FakeSource(notices, options.messages);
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
    relevance: options.relevance,
    now: options.now,
  });
  return { service, source, translator, notifier, stateFile };
}
