/** One announcement as published on the school portal (original language, Polish). */
export interface Notice {
  /** Stable identifier. The portal shows no ids, so sources derive one from the notice's fields. */
  id: string;
  title: string;
  author: string;
  /** Publication date exactly as the portal shows it, e.g. "2026-11-28". */
  date: string;
  /** Plain text with paragraph breaks preserved. */
  content: string;
  /** "announcement" (Ogłoszenia, the default) or "message" (Wiadomości). */
  kind?: "announcement" | "message";
  /** The message has a file attached in Librus (attachments are not downloaded). */
  hasAttachment?: boolean;
}

/** A received message as listed in the inbox, without its text. */
export interface MessageListItem {
  /** "msg-" followed by the Librus message id. */
  id: string;
  sender: string;
  subject: string;
  /** As the portal shows it, e.g. "2026-11-30 12:20:32". */
  date: string;
  /** Shown as unread in Librus. */
  unread: boolean;
  hasAttachment: boolean;
}

/** Ukrainian translation of a notice. */
export interface Translation {
  title: string;
  content: string;
  /** One or two sentences: what the parent needs to do and by when. */
  summary: string;
}

/** Where notices come from (Librus, demo fixtures, ...). */
export interface NoticeSource {
  readonly name: string;
  /** Announcements (Ogłoszenia). */
  fetchNotices(): Promise<Notice[]>;
  /** Received messages (Wiadomości) without their text. Listing does not change their read status. */
  listMessages?(): Promise<MessageListItem[]>;
  /** One received message with its full text. On Librus, opening a message marks it as read. */
  getMessage?(id: string): Promise<Notice>;
}

export interface Translator {
  translate(notice: Notice): Promise<Translation>;
}

/**
 * What the class check sees: an announcement with its full text, or an unopened message
 * with only its subject and sender (opening it would mark it as read in Librus).
 */
export interface RelevanceInput {
  id: string;
  kind: "announcement" | "message";
  title: string;
  author: string;
  content?: string;
}

export interface RelevanceDecision {
  /** True when the item concerns the child's class (or the whole school). */
  relevant: boolean;
  /** Who the item is meant for, in a few words, e.g. "whole school", "grades 7-8". */
  audience: string;
}

/** Decides whether an announcement or message concerns the child's class. */
export interface RelevanceChecker {
  check(item: RelevanceInput): Promise<RelevanceDecision>;
}

/** Delivers a ready-to-send message (Telegram HTML) to the parent. */
export interface Notifier {
  readonly name: string;
  send(message: string): Promise<void>;
}

/** An error whose message is safe and useful to show to the user as is. */
export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UserFacingError";
  }
}
