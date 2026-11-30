import { describe, expect, it, vi } from "vitest";
import { escapeHtml, formatNoticeMessage, splitMessage, TelegramNotifier } from "../src/notifiers/telegram.js";
import { UserFacingError } from "../src/types.js";

describe("formatNoticeMessage", () => {
  it("shows the translation, the summary and the original title, with HTML escaped", () => {
    const text = formatNoticeMessage(
      { id: "x", title: "Zebranie <3b>", author: "Anna Kowalska", date: "2026-11-24", content: "..." },
      { title: "[uk] Meeting <3b>", content: "[uk] Text & details", summary: "[uk] Come on 4 December at 17:30." },
    );
    expect(text).toBe(
      [
        "🏫 <b>[uk] Meeting &lt;3b&gt;</b>",
        "📅 2026-11-24 · ✍️ Anna Kowalska",
        "",
        "📌 <b>Summary:</b> [uk] Come on 4 December at 17:30.",
        "",
        "[uk] Text &amp; details",
        "",
        "🇵🇱 <i>Zebranie &lt;3b&gt;</i>",
      ].join("\n"),
    );
  });
});

describe("formatNoticeMessage for messages", () => {
  it("marks a message with an envelope and notes an attachment", () => {
    const text = formatNoticeMessage(
      { id: "msg-1", kind: "message", title: "Strój", author: "Anna Kowalska", date: "2026-11-30 12:20:32", content: "...", hasAttachment: true },
      { title: "[uk] Clothes", content: "[uk] Text", summary: "[uk] Prepare clothes." },
    );
    expect(text.split("\n")[0]).toBe("✉️ <b>[uk] Clothes</b>");
    expect(text).toContain("📅 2026-11-30 12:20:32 · 👤 Anna Kowalska");
    expect(text).toContain("📎 <i>Has an attachment: open the message in Librus to see it.</i>");
  });
});

describe("splitMessage", () => {
  it("keeps short messages whole", () => {
    expect(splitMessage("abc", 10)).toEqual(["abc"]);
  });

  it("splits on line breaks, then on spaces, never above the limit", () => {
    const text = ["line one", "line two", "a very long line that has to be broken on spaces"].join("\n");
    const chunks = splitMessage(text, 20);
    expect(chunks.every((c) => c.length <= 20)).toBe(true);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
    expect(chunks[0]).toBe("line one\nline two");
  });
});

describe("escapeHtml", () => {
  it("escapes the characters Telegram's HTML mode needs", () => {
    expect(escapeHtml("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
  });
});

describe("TelegramNotifier", () => {
  it("posts the message to sendMessage with HTML parse mode", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true, result: {} }));
    const notifier = new TelegramNotifier({ botToken: "123:ABC", chatId: "42", fetch: fetchMock as unknown as typeof fetch });

    await notifier.send("<b>hi</b>");

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.telegram.org/bot123:ABC/sendMessage");
    expect(JSON.parse(String(init.body))).toMatchObject({ chat_id: "42", text: "<b>hi</b>", parse_mode: "HTML" });
  });

  it("reports Telegram's error without exposing the bot token", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: false, description: "Bad Request: chat not found" }, { status: 400 }));
    const notifier = new TelegramNotifier({ botToken: "123:SECRET", chatId: "42", fetch: fetchMock as unknown as typeof fetch });

    const attempt = notifier.send("hi");
    await expect(attempt).rejects.toBeInstanceOf(UserFacingError);
    await expect(attempt).rejects.toThrow("chat not found");
    await expect(attempt).rejects.not.toThrow("SECRET");
  });

  it("hides the token when the network request itself fails", async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError("fetch failed: https://api.telegram.org/bot123:SECRET/sendMessage");
    });
    const notifier = new TelegramNotifier({ botToken: "123:SECRET", chatId: "42", fetch: fetchMock as unknown as typeof fetch });

    await expect(notifier.send("hi")).rejects.toThrow(/^Telegram: could not connect/);
  });
});
