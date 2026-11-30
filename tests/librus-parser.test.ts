import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  htmlToText,
  looksLikeLoginPage,
  noticeId,
  parseAnnouncementsHtml,
  parseInboxHtml,
  parseMessageHtml,
} from "../src/sources/librus-parser.js";

const fixture = readFileSync(new URL("./fixtures/ogloszenia.html", import.meta.url), "utf8");

describe("parseAnnouncementsHtml", () => {
  it("reads title, author, date and text of every announcement", () => {
    const notices = parseAnnouncementsHtml(fixture);

    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatchObject({
      title: "Zebranie z rodzicami klasy 3b",
      author: "Anna Kowalska",
      date: "2026-11-24",
      content: "Szanowni Państwo,\nzapraszam na zebranie 4 grudnia o godz. 17:30 w sali nr 12.\n\nWychowawczyni & zespół nauczycieli",
    });
    expect(notices[1]).toMatchObject({
      title: "Dzień wolny od zajęć",
      author: "Dyrekcja szkoły",
      date: "2026-11-28",
      content: "22 grudnia jest dniem wolnym od zajęć.\nŚwietlica czynna w godz. 7:00–16:00.",
    });
  });

  it("gives each announcement a stable id", () => {
    const [first] = parseAnnouncementsHtml(fixture);
    expect(first?.id).toBe(noticeId("Zebranie z rodzicami klasy 3b", "2026-11-24", "Anna Kowalska"));
    expect(parseAnnouncementsHtml(fixture)[0]?.id).toBe(first?.id);
    expect(first?.id).toMatch(/^[0-9a-f]{16}$/);
  });

  it("falls back to row order when the labels are not recognised", () => {
    const html = `<table class="decorated"><thead><tr><td>Tytuł</td></tr></thead><tbody>
      <tr class="line0"><th>Kto</th><td>Jan Nowak</td></tr>
      <tr class="line1"><th>Kiedy</th><td>2026-12-01</td></tr>
      <tr class="line0"><th>Co</th><td>Tekst</td></tr></tbody></table>`;
    expect(parseAnnouncementsHtml(html)[0]).toMatchObject({ author: "Jan Nowak", date: "2026-12-01", content: "Tekst" });
  });

  it("returns an empty list when there are no announcements", () => {
    const html = `<div class="container border-red resizeable center"><div><p>Brak ogłoszeń.</p></div></div>`;
    expect(parseAnnouncementsHtml(html)).toEqual([]);
  });
});

describe("htmlToText", () => {
  it("keeps line breaks and decodes entities", () => {
    expect(htmlToText("a<br>b&nbsp;&nbsp;c<br/><br/><br/>d &lt;e&gt;")).toBe("a\nb c\n\nd <e>");
  });
});

describe("looksLikeLoginPage", () => {
  it("detects the Synergia login page but not the announcements page", () => {
    expect(looksLikeLoginPage(`<form action="/loguj" method="post"><input name="login"></form>`)).toBe(true);
    expect(looksLikeLoginPage(fixture)).toBe(false);
  });
});

const inbox = readFileSync(new URL("./fixtures/wiadomosci.html", import.meta.url), "utf8");
const messagePage = readFileSync(new URL("./fixtures/wiadomosc.html", import.meta.url), "utf8");

describe("parseInboxHtml", () => {
  it("reads id, sender, subject, date, unread and attachment of each message, and the page count", () => {
    const { messages, pages } = parseInboxHtml(inbox);

    expect(pages).toBe(2);
    expect(messages).toEqual([
      { id: "msg-7500000", sender: "Anna Kowalska", subject: "Strój na jasełka", date: "2026-11-30 12:20:32", unread: true, hasAttachment: false },
      { id: "msg-7498547", sender: "Piotr Zieliński", subject: "Zaległa praca domowa", date: "2026-11-27 09:15:00", unread: false, hasAttachment: true },
    ]);
  });

  it("returns no messages for an empty inbox", () => {
    const html = `<table class="decorated stretch"><tbody><tr class="line0"><td colspan="6">Brak wiadomości</td></tr></tbody></table>`;
    expect(parseInboxHtml(html)).toEqual({ messages: [], pages: 1 });
  });
});

describe("parseMessageHtml", () => {
  it("reads the header fields and the text", () => {
    expect(parseMessageHtml(messagePage, "msg-7500000")).toEqual({
      id: "msg-7500000",
      kind: "message",
      title: "Strój na jasełka",
      author: "Anna Kowalska (Kowalska Anna)",
      date: "2026-11-30 12:20:32",
      content: "Dzień dobry,\n\nproszę o białą koszulkę & ciemne spodnie na 18 grudnia.\n\nPozdrawiam",
    });
  });

  it("fails clearly when the page has no message text", () => {
    expect(() => parseMessageHtml("<html></html>", "msg-1")).toThrow("message text not found");
  });

  it("is not mistaken for a login page because of the log-out link", () => {
    expect(looksLikeLoginPage(messagePage)).toBe(false);
    expect(looksLikeLoginPage(inbox)).toBe(false);
  });
});
