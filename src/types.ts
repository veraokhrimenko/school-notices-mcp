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
  fetchNotices(): Promise<Notice[]>;
}

export interface Translator {
  translate(notice: Notice): Promise<Translation>;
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
