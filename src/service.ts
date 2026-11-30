import { formatNoticeMessage } from "./notifiers/telegram.js";
import type { StateStore } from "./store.js";
import {
  type MessageListItem,
  type Notice,
  type NoticeSource,
  type Notifier,
  type RelevanceChecker,
  type RelevanceDecision,
  type RelevanceInput,
  type Translation,
  type Translator,
  UserFacingError,
} from "./types.js";

export interface NoticeServiceDeps {
  source: NoticeSource;
  /** Null when ANTHROPIC_API_KEY is not configured. */
  translator: Translator | null;
  /** Null when Telegram is not configured. */
  notifier: Notifier | null;
  store: StateStore;
  /** Model name recorded next to cached translations. */
  model: string;
  /** How long fetched notices are reused, so list + get do not hit the portal twice. */
  cacheTtlMs?: number;
  /**
   * check_and_notify only sends announcements published at most this many days ago
   * (0 = today, 1 = today and yesterday). Undefined means no limit. Messages are not
   * limited by date: every unread one is sent.
   */
  maxAgeDays?: number;
  /** When set, only items that concern this class (or the whole school) are sent. */
  relevance?: { checker: RelevanceChecker; childClass: string } | null;
  now?: () => number;
}

export interface NoticeListItem {
  id: string;
  title: string;
  author: string;
  date: string;
  /** False once the notice was sent to Telegram (or marked as sent). */
  is_new: boolean;
}

export interface MessageListEntry extends MessageListItem {
  /** False once the message was sent to Telegram (or marked as sent). */
  is_new: boolean;
}

export interface CheckResult {
  dry_run: boolean;
  /** Announcements and messages to send (before the `max` limit). */
  new_count: number;
  /** Of those: announcements not sent yet and recent enough. */
  new_announcements: number;
  /** Of those: messages unread in Librus (or opened earlier but not delivered) and not sent yet. */
  new_messages: number;
  /** Announcements not sent yet but older than the max_age_days window; they are never sent. */
  skipped_old: number;
  /** Items left out because they concern other classes only (unopened messages stay unread in Librus). */
  skipped_other_classes: { id: string; title: string; audience: string }[];
  /** Ids sent to Telegram in this run (empty on a dry run). */
  sent: string[];
  /** Items left for the next run because of the `max` limit. */
  remaining: number;
  /** The messages that were (or, on a dry run, would be) sent. */
  messages: { id: string; text: string }[];
  /** Items that failed; they stay new and are retried on the next run. */
  errors: { id: string; title: string; error: string }[];
}

/** Something check_and_notify may send: an announcement, or a message that is opened only when its turn comes. */
interface Candidate {
  id: string;
  title: string;
  date: string;
  /** What the class check sees (a message only by its subject and sender). */
  input: RelevanceInput;
  load: () => Promise<Notice>;
}

type CheckOptions = { maxAgeDays?: number | null; includeMessages?: boolean; classFilter?: boolean };

/** The local calendar date `daysBack` days before `ms`, as YYYY-MM-DD. */
export function localDate(ms: number, daysBack = 0): string {
  const d = new Date(ms);
  d.setDate(d.getDate() - daysBack);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * True when the date (YYYY-MM-DD, possibly followed by a time) is on or after `cutoff`.
 * A date in any other format is treated as recent, so a notice is never silently dropped.
 */
function isOnOrAfter(date: string, cutoff: string): boolean {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(date.trim());
  return match ? match[0] >= cutoff : true;
}

const newestFirst = (a: { date: string }, b: { date: string }) => b.date.localeCompare(a.date);
const oldestFirst = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);

export class NoticeService {
  private cache: { at: number; notices: Notice[] } | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: NoticeServiceDeps) {
    this.now = deps.now ?? Date.now;
  }

  get sourceName(): string {
    return this.deps.source.name;
  }

  get notifierName(): string | null {
    return this.deps.notifier?.name ?? null;
  }

  get supportsMessages(): boolean {
    return Boolean(this.deps.source.listMessages && this.deps.source.getMessage);
  }

  private async fetchNotices(fresh = false): Promise<Notice[]> {
    const ttl = this.deps.cacheTtlMs ?? 60_000;
    if (!fresh && this.cache && this.now() - this.cache.at < ttl) return this.cache.notices;
    const notices = await this.deps.source.fetchNotices();
    this.cache = { at: this.now(), notices };
    return notices;
  }

  private messageSource(): Required<Pick<NoticeSource, "listMessages" | "getMessage">> {
    const { listMessages, getMessage } = this.deps.source;
    if (!listMessages || !getMessage) {
      throw new UserFacingError(`The "${this.sourceName}" source has no messages.`);
    }
    return { listMessages: listMessages.bind(this.deps.source), getMessage: getMessage.bind(this.deps.source) };
  }

  async listNotices(options: { limit?: number; onlyNew?: boolean } = {}): Promise<NoticeListItem[]> {
    await this.deps.store.reload();
    const notices = await this.fetchNotices();
    return notices
      .map((n) => ({ id: n.id, title: n.title, author: n.author, date: n.date, is_new: !this.deps.store.isSent(n.id) }))
      .filter((n) => !options.onlyNew || n.is_new)
      .sort(newestFirst)
      .slice(0, options.limit ?? 10);
  }

  async getNotice(id: string, options: { translate?: boolean } = {}): Promise<{ notice: Notice; translation: Translation | null }> {
    await this.deps.store.reload();
    let notice = (await this.fetchNotices()).find((n) => n.id === id);
    if (!notice) notice = (await this.fetchNotices(true)).find((n) => n.id === id);
    if (!notice) {
      throw new UserFacingError(`Announcement with id "${id}" not found. Call list_notices first to get the current ids.`);
    }
    const translation = options.translate === false ? null : await this.translate(notice);
    return { notice, translation };
  }

  /** Received messages, newest first, without opening them (their read status does not change). */
  async listMessages(options: { limit?: number; onlyUnread?: boolean } = {}): Promise<MessageListEntry[]> {
    await this.deps.store.reload();
    const messages = await this.messageSource().listMessages();
    return messages
      .filter((m) => !options.onlyUnread || m.unread)
      .map((m) => ({ ...m, is_new: !this.deps.store.isSent(m.id) }))
      .sort(newestFirst)
      .slice(0, options.limit ?? 20);
  }

  /** Opens one message (Librus then shows it as read) and translates it unless asked not to. */
  async getMessage(id: string, options: { translate?: boolean } = {}): Promise<{ message: Notice; translation: Translation | null }> {
    await this.deps.store.reload();
    const message = this.deps.store.getPendingMessage(id) ?? (await this.messageSource().getMessage(id));
    const translation = options.translate === false ? null : await this.translate(message);
    return { message, translation };
  }

  /** Translates a notice, using the cached translation when there is one. */
  private async translate(notice: Notice): Promise<Translation> {
    const cached = this.deps.store.getTranslation(notice.id);
    if (cached) return cached;
    if (!this.deps.translator) {
      throw new UserFacingError("Translation is unavailable: ANTHROPIC_API_KEY is not set.");
    }
    const translation = await this.deps.translator.translate(notice);
    this.deps.store.setTranslation(notice.id, translation, this.deps.model);
    await this.deps.store.save();
    return translation;
  }

  /** Opens a message for delivery and remembers it until it is sent (opening marks it read in Librus). */
  private async openForDelivery(item: MessageListItem): Promise<Notice> {
    const pending = this.deps.store.getPendingMessage(item.id);
    if (pending) return pending;
    const message = { ...(await this.messageSource().getMessage(item.id)), hasAttachment: item.hasAttachment };
    this.deps.store.setPendingMessage(message);
    await this.deps.store.save();
    return message;
  }

  /**
   * Sends to Telegram, oldest first:
   * - announcements not sent yet from the last `maxAgeDays` days (with a daily run at 17:00 and
   *   maxAgeDays = 1: today's plus yesterday's published after the previous run);
   * - every message that is unread in Librus and not sent yet, whatever its date;
   * keeping, when a class is configured, only items that concern that class or the whole school
   * (a message is judged by its subject before it is opened, so a skipped one stays unread).
   *
   * A message is opened only when its turn comes, and is kept in the state file from then on
   * until it is delivered. Each item is marked as sent right after its message goes out, so a
   * failure halfway never causes duplicates on the next run.
   */
  async checkAndNotify(options: CheckOptions & { dryRun?: boolean; max?: number } = {}): Promise<CheckResult> {
    const notifier = this.deps.notifier;
    const dryRun = options.dryRun ?? false;
    if (!dryRun && !notifier) {
      throw new UserFacingError(
        "Telegram is not configured (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID). Run with dry_run=true to only preview the messages.",
      );
    }

    await this.deps.store.reload();
    const store = this.deps.store;
    const { announcements, messages, skippedOld, errors } = await this.collectCandidates(options);
    const { kept, skipped } = await this.applyClassFilter([...announcements, ...messages], options, errors);
    const candidates = kept.sort(oldestFirst);
    const batch = candidates.slice(0, options.max ?? 10);

    const result: CheckResult = {
      dry_run: dryRun,
      new_count: candidates.length,
      new_announcements: candidates.filter((c) => c.input.kind === "announcement").length,
      new_messages: candidates.filter((c) => c.input.kind === "message").length,
      skipped_old: skippedOld,
      skipped_other_classes: skipped,
      sent: [],
      remaining: candidates.length - batch.length,
      messages: [],
      errors,
    };

    for (const candidate of batch) {
      try {
        const notice = await candidate.load();
        const text = formatNoticeMessage(notice, await this.translate(notice));
        result.messages.push({ id: notice.id, text });
        if (!dryRun && notifier) {
          await notifier.send(text);
          store.markSent(notice.id);
          await store.save();
          result.sent.push(notice.id);
        }
      } catch (error) {
        result.errors.push({ id: candidate.id, title: candidate.title, error: (error as Error).message });
      }
    }
    return result;
  }

  /**
   * Shows which of the items check_and_notify would consider are kept or left out by the class
   * filter, without translating, sending or opening anything. Decisions are cached, so the next
   * real run does not check them again.
   */
  async previewClassFilter(options: CheckOptions = {}): Promise<{
    kept: { id: string; kind: string; date: string; title: string; audience: string }[];
    skipped: CheckResult["skipped_other_classes"];
    errors: CheckResult["errors"];
  }> {
    await this.deps.store.reload();
    const { announcements, messages, errors } = await this.collectCandidates(options);
    const { kept, skipped } = await this.applyClassFilter([...announcements, ...messages], options, errors);
    const childClass = this.deps.relevance?.childClass;
    return {
      kept: kept.sort(oldestFirst).map((c) => ({
        id: c.id,
        kind: c.input.kind,
        date: c.date,
        title: c.title,
        audience: (childClass && this.deps.store.getRelevance(c.id, childClass)?.audience) || "no class filter",
      })),
      skipped,
      errors,
    };
  }

  /** Announcements within the date window and unread (or opened but undelivered) messages, not sent yet. */
  private async collectCandidates(options: CheckOptions): Promise<{
    announcements: Candidate[];
    messages: Candidate[];
    skippedOld: number;
    errors: CheckResult["errors"];
  }> {
    const store = this.deps.store;
    const errors: CheckResult["errors"] = [];

    const unsent = (await this.fetchNotices(true)).filter((n) => !store.isSent(n.id));
    // An explicit null in options means "no limit"; undefined falls back to the configured window.
    const maxAgeDays = options.maxAgeDays === undefined ? this.deps.maxAgeDays : options.maxAgeDays;
    const cutoff = maxAgeDays == null ? null : localDate(this.now(), maxAgeDays);
    const announcements: Candidate[] = unsent
      .filter((n) => cutoff === null || isOnOrAfter(n.date, cutoff))
      .map((n) => ({
        id: n.id,
        title: n.title,
        date: n.date,
        input: { id: n.id, kind: "announcement", title: n.title, author: n.author, content: n.content },
        load: async () => n,
      }));

    let messages: Candidate[] = [];
    if ((options.includeMessages ?? true) && this.supportsMessages) {
      try {
        const inbox = await this.messageSource().listMessages();
        const pending = new Set(store.pendingMessageIds());
        messages = inbox
          .filter((m) => !store.isSent(m.id) && (m.unread || pending.has(m.id)))
          .map((m) => ({
            id: m.id,
            title: m.subject,
            date: m.date,
            input: { id: m.id, kind: "message", title: m.subject, author: m.sender },
            load: () => this.openForDelivery(m),
          }));
      } catch (error) {
        errors.push({ id: "inbox", title: "Messages", error: (error as Error).message });
      }
    }
    return { announcements, messages, skippedOld: unsent.length - announcements.length, errors };
  }

  /**
   * Keeps the items that concern the child's class. Each decision is cached per class. If the
   * check fails, the item is kept: missing something important is worse than an extra message.
   */
  private async applyClassFilter(
    candidates: Candidate[],
    options: CheckOptions,
    errors: CheckResult["errors"],
  ): Promise<{ kept: Candidate[]; skipped: CheckResult["skipped_other_classes"] }> {
    const relevance = this.deps.relevance;
    if (!relevance || options.classFilter === false) return { kept: candidates, skipped: [] };

    const kept: Candidate[] = [];
    const skipped: CheckResult["skipped_other_classes"] = [];
    for (const candidate of candidates) {
      let decision: RelevanceDecision | undefined = this.deps.store.getRelevance(candidate.id, relevance.childClass);
      if (!decision) {
        try {
          decision = await relevance.checker.check(candidate.input);
          this.deps.store.setRelevance(candidate.id, decision, relevance.childClass);
          await this.deps.store.save();
        } catch (error) {
          errors.push({
            id: candidate.id,
            title: candidate.title,
            error: `class check failed, sending it anyway: ${(error as Error).message}`,
          });
          decision = { relevant: true, audience: "unknown" };
        }
      }
      if (decision.relevant) kept.push(candidate);
      else skipped.push({ id: candidate.id, title: candidate.title, audience: decision.audience });
    }
    return { kept, skipped };
  }

  /**
   * Marks every announcement and every received message currently on the portal as sent,
   * so only future ones are delivered. Messages are not opened.
   */
  async markAllAsSent(): Promise<number> {
    await this.deps.store.reload();
    const ids = (await this.fetchNotices(true)).map((n) => n.id);
    if (this.supportsMessages) ids.push(...(await this.messageSource().listMessages()).map((m) => m.id));
    let marked = 0;
    for (const id of ids) {
      if (!this.deps.store.isSent(id)) {
        this.deps.store.markSent(id);
        marked++;
      }
    }
    await this.deps.store.save();
    return marked;
  }
}
