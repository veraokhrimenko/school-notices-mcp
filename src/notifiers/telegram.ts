import { type Notice, type Notifier, type Translation, UserFacingError } from "../types.js";

/** Telegram allows 4096 characters per message; keep a margin for safety. */
export const TELEGRAM_LIMIT = 4000;

export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Builds the Telegram message (HTML parse mode) for one translated announcement or message. */
export function formatNoticeMessage(notice: Notice, translation: Translation): string {
  const isMessage = notice.kind === "message";
  const lines = [
    `${isMessage ? "✉️" : "🏫"} <b>${escapeHtml(translation.title)}</b>`,
    `📅 ${escapeHtml(notice.date)} · ${isMessage ? "👤" : "✍️"} ${escapeHtml(notice.author)}`,
    "",
  ];
  if (translation.summary.trim()) {
    lines.push(`📌 <b>Summary:</b> ${escapeHtml(translation.summary.trim())}`, "");
  }
  lines.push(escapeHtml(translation.content.trim()), "");
  if (notice.hasAttachment) {
    lines.push("📎 <i>Has an attachment: open the message in Librus to see it.</i>", "");
  }
  lines.push(`🇵🇱 <i>${escapeHtml(notice.title)}</i>`);
  return lines.join("\n");
}

/**
 * Splits a message into chunks of at most `limit` characters, on line breaks where possible,
 * then on spaces. Formatting tags only wrap single lines, so a split never cuts through a tag.
 */
export function splitMessage(text: string, limit = TELEGRAM_LIMIT): string[] {
  if (text.length <= limit) return [text];

  const chunks: string[] = [];
  let current = "";
  const push = () => {
    if (current.trim()) chunks.push(current.trimEnd());
    current = "";
  };

  for (const line of text.split("\n")) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }
    push();
    if (line.length <= limit) {
      current = line;
      continue;
    }
    // A single line longer than the limit: break it on spaces (or hard-break a giant word).
    let rest = line;
    while (rest.length > limit) {
      let cut = rest.lastIndexOf(" ", limit);
      if (cut <= 0) cut = limit;
      chunks.push(rest.slice(0, cut).trimEnd());
      rest = rest.slice(cut).trimStart();
    }
    current = rest;
  }
  push();
  return chunks;
}

export interface TelegramOptions {
  botToken: string;
  chatId: string;
  /** Injected in tests; defaults to the global fetch. */
  fetch?: typeof fetch;
}

/** Sends messages through the Telegram Bot API (sendMessage). */
export class TelegramNotifier implements Notifier {
  readonly name = "telegram";
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: TelegramOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async send(message: string): Promise<void> {
    for (const chunk of splitMessage(message)) {
      let response: Response;
      try {
        response = await this.fetchImpl(`https://api.telegram.org/bot${this.options.botToken}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: this.options.chatId,
            text: chunk,
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
          }),
        });
      } catch {
        // The underlying error can contain the request URL, which includes the bot token.
        throw new UserFacingError("Telegram: could not connect to api.telegram.org.");
      }
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!response.ok || !body.ok) {
        throw new UserFacingError(`Telegram rejected the message: ${body.description ?? `HTTP ${response.status}`}`);
      }
    }
  }
}
