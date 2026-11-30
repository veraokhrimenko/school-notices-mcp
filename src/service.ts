import { formatNoticeMessage } from "./notifiers/telegram.js";
import type { StateStore } from "./store.js";
import { type Notice, type NoticeSource, type Notifier, type Translation, type Translator, UserFacingError } from "./types.js";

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
   * check_and_notify only sends notices published at most this many days ago
   * (0 = today, 1 = today and yesterday). Undefined means no limit.
   */
  maxAgeDays?: number;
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

export interface CheckResult {
  dry_run: boolean;
  /** Notices not sent yet and recent enough to send. */
  new_count: number;
  /** Notices not sent yet but older than the max_age_days window; they are never sent. */
  skipped_old: number;
  /** Ids sent to Telegram in this run (empty on a dry run). */
  sent: string[];
  /** New notices left for the next run because of the `max` limit. */
  remaining: number;
  /** The messages that were (or, on a dry run, would be) sent. */
  messages: { id: string; text: string }[];
  /** Notices that failed; they stay "new" and are retried on the next run. */
  errors: { id: string; title: string; error: string }[];
}

/** Oldest first, so messages arrive in Telegram in publication order. */
function byDateAscending(a: Notice, b: Notice): number {
  return a.date.localeCompare(b.date);
}

/** The local calendar date `daysBack` days before `ms`, as YYYY-MM-DD. */
export function localDate(ms: number, daysBack = 0): string {
  const d = new Date(ms);
  d.setDate(d.getDate() - daysBack);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * True when the notice was published on or after `cutoff` (YYYY-MM-DD).
 * Librus shows dates as YYYY-MM-DD (sometimes followed by a time); a date in any other
 * format is treated as recent, so a notice is never silently dropped.
 */
function isOnOrAfter(notice: Notice, cutoff: string): boolean {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(notice.date.trim());
  return match ? match[0] >= cutoff : true;
}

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

  private async fetchNotices(fresh = false): Promise<Notice[]> {
    const ttl = this.deps.cacheTtlMs ?? 60_000;
    if (!fresh && this.cache && this.now() - this.cache.at < ttl) return this.cache.notices;
    const notices = await this.deps.source.fetchNotices();
    this.cache = { at: this.now(), notices };
    return notices;
  }

  async listNotices(options: { limit?: number; onlyNew?: boolean } = {}): Promise<NoticeListItem[]> {
    await this.deps.store.reload();
    const notices = await this.fetchNotices();
    return notices
      .map((n) => ({ id: n.id, title: n.title, author: n.author, date: n.date, is_new: !this.deps.store.isSent(n.id) }))
      .filter((n) => !options.onlyNew || n.is_new)
      .sort((a, b) => b.date.localeCompare(a.date))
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

  /**
   * Finds notices that were not sent yet, translates them and sends them to Telegram,
   * oldest first. Each notice is marked as sent right after its message goes out, so a
   * failure halfway never causes duplicates on the next run.
   *
   * Only notices from the last `maxAgeDays` days are sent. With a daily run at 17:00 and
   * maxAgeDays = 1, that is today's notices plus yesterday's ones published after the
   * previous run (the earlier ones are already marked as sent).
   */
  async checkAndNotify(
    options: { dryRun?: boolean; max?: number; maxAgeDays?: number | null } = {},
  ): Promise<CheckResult> {
    const notifier = this.deps.notifier;
    const dryRun = options.dryRun ?? false;
    if (!dryRun && !notifier) {
      throw new UserFacingError(
        "Telegram is not configured (TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID). Run with dry_run=true to only preview the messages.",
      );
    }

    await this.deps.store.reload();
    const unsent = (await this.fetchNotices(true)).filter((n) => !this.deps.store.isSent(n.id));
    // An explicit null in options means "no limit"; undefined falls back to the configured window.
    const maxAgeDays = options.maxAgeDays === undefined ? this.deps.maxAgeDays : options.maxAgeDays;
    const cutoff = maxAgeDays == null ? null : localDate(this.now(), maxAgeDays);
    const fresh = unsent.filter((n) => cutoff === null || isOnOrAfter(n, cutoff)).sort(byDateAscending);
    const batch = fresh.slice(0, options.max ?? 10);

    const result: CheckResult = {
      dry_run: dryRun,
      new_count: fresh.length,
      skipped_old: unsent.length - fresh.length,
      sent: [],
      remaining: fresh.length - batch.length,
      messages: [],
      errors: [],
    };

    for (const notice of batch) {
      try {
        const text = formatNoticeMessage(notice, await this.translate(notice));
        result.messages.push({ id: notice.id, text });
        if (!dryRun && notifier) {
          await notifier.send(text);
          this.deps.store.markSent(notice.id);
          await this.deps.store.save();
          result.sent.push(notice.id);
        }
      } catch (error) {
        result.errors.push({ id: notice.id, title: notice.title, error: (error as Error).message });
      }
    }
    return result;
  }

  /** Marks every notice currently on the portal as sent, so only future ones are delivered. */
  async markAllAsSent(): Promise<number> {
    await this.deps.store.reload();
    const notices = await this.fetchNotices(true);
    let marked = 0;
    for (const notice of notices) {
      if (!this.deps.store.isSent(notice.id)) {
        this.deps.store.markSent(notice.id);
        marked++;
      }
    }
    await this.deps.store.save();
    return marked;
  }
}
