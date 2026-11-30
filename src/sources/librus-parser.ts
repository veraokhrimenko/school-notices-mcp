import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import type { MessageListItem, Notice } from "../types.js";

/** Stable id for a notice: the portal page has no ids, so hash the fields that identify it. */
export function noticeId(title: string, date: string, author: string): string {
  return createHash("sha256").update(`${date}\u0000${author}\u0000${title}`).digest("hex").slice(0, 16);
}

/** Converts a fragment of portal HTML to plain text, keeping line breaks from <br> and <p>. */
export function htmlToText(html: string): string {
  const $ = cheerio.load(`<div id="root">${html}</div>`);
  $("br").replaceWith("\n");
  $("p, div, li").each((_, el) => {
    $(el).append("\n");
  });
  const text = $("#root").text();
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

type Field = "author" | "date" | "content";

/** Row labels as Librus shows them ("Dodał", "Data publikacji", "Treść"). */
function fieldForLabel(label: string): Field | undefined {
  const l = label.toLowerCase();
  if (l.startsWith("dodał") || l.startsWith("dodal") || l.startsWith("autor")) return "author";
  if (l.startsWith("data")) return "date";
  if (l.startsWith("treść") || l.startsWith("tresc")) return "content";
  return undefined;
}

/**
 * Parses https://synergia.librus.pl/ogloszenia.
 *
 * Each announcement is a `table.decorated`: the title is in `thead`, and the body rows
 * (`tr.line0` / `tr.line1`) hold, in order, the author, the publication date and the text,
 * each as `<th>label</th><td>value</td>`. Rows are matched by label first and by position
 * as a fallback, so a renamed label does not break parsing.
 */
export function parseAnnouncementsHtml(html: string): Notice[] {
  const $ = cheerio.load(html);
  const notices: Notice[] = [];

  $("table.decorated").each((_, table) => {
    const $table = $(table);
    const title = oneLine($table.find("thead td").first().text() || $table.find("thead").text());

    let rows = $table.find("tr.line0, tr.line1").toArray();
    if (rows.length === 0) rows = $table.find("tbody tr").toArray();

    const byLabel: Partial<Record<Field, string>> = {};
    const byPosition: string[] = [];
    for (const row of rows) {
      const $row = $(row);
      const value = htmlToText($row.find("td").first().html() ?? "");
      byPosition.push(value);
      const field = fieldForLabel(oneLine($row.find("th").first().text()));
      if (field && byLabel[field] === undefined) byLabel[field] = value;
    }

    const author = oneLine(byLabel.author ?? byPosition[0] ?? "");
    const date = oneLine(byLabel.date ?? byPosition[1] ?? "");
    const content = byLabel.content ?? byPosition[2] ?? "";

    if (!title && !content) return;
    notices.push({ id: noticeId(title, date, author), title, author, date, content });
  });

  return notices;
}

/**
 * True when Synergia served its login page instead of the requested one (session expired).
 * `/loguj` with the slash, so the "/wyloguj" (log out) link on every page does not match.
 */
export function looksLikeLoginPage(html: string): boolean {
  const $ = cheerio.load(html);
  return $("form[action*='/loguj'], input[type='password']").length > 0;
}

/** Inbox row link: /wiadomosci/1/5/<message id>/f0 */
const MESSAGE_LINK = /\/wiadomosci\/1\/5\/(\d+)/;

/** "msg-123" for Librus message 123. */
export const messageId = (librusId: string | number) => `msg-${librusId}`;

/**
 * Parses the received-messages list, https://synergia.librus.pl/wiadomosci/1/5.
 *
 * Rows of `table.decorated.stretch` have six cells: checkbox, attachment icon, sender,
 * subject, sent date, delete. Unread messages are rendered in bold (a `font-weight: bold`
 * style on a cell, or a <b>/<strong> element). The pager reads "Strona 1 z 2".
 */
export function parseInboxHtml(html: string): { messages: MessageListItem[]; pages: number } {
  const $ = cheerio.load(html);
  const messages: MessageListItem[] = [];

  $("table.decorated.stretch tbody tr").each((_, row) => {
    const $row = $(row);
    const cells = $row.children("td");
    const href = $row.find("a[href*='/wiadomosci/1/5/']").first().attr("href") ?? "";
    const match = MESSAGE_LINK.exec(href);
    if (!match || cells.length < 5) return; // e.g. the "Brak wiadomości" row of an empty inbox

    messages.push({
      id: messageId(match[1]!),
      sender: oneLine(cells.eq(2).text()),
      subject: oneLine(cells.eq(3).text()),
      date: oneLine(cells.eq(4).text()),
      unread: $row.find("[style*='bold'], b, strong").length > 0,
      hasAttachment: cells.eq(1).find("img").length > 0,
    });
  });

  const pager = /Strona\s+\d+\s+z\s+(\d+)/.exec($("div.pagination").text());
  return { messages, pages: pager ? Number(pager[1]) : 1 };
}

/**
 * Parses one message page, https://synergia.librus.pl/wiadomosci/1/5/<id>/f0.
 * Header rows are `<td class="medium left">label</td><td class="left">value</td>`
 * ("Nadawca", "Temat", "Wysłano"); the text is in `.container-message-content`.
 */
export function parseMessageHtml(html: string, id: string): Notice {
  const $ = cheerio.load(html);
  const body = $(".container-message-content").first();
  if (body.length === 0) {
    throw new Error("message text not found on the page");
  }

  const header: Record<string, string> = {};
  $("tr").each((_, tr) => {
    const cells = $(tr).children("td");
    if (cells.length < 2 || !cells.first().hasClass("medium")) return;
    const label = oneLine(cells.first().text()).toLowerCase();
    const value = oneLine(cells.last().text());
    if (label.startsWith("nadawca")) header.sender ??= value;
    else if (label.startsWith("temat")) header.subject ??= value;
    else if (label.startsWith("wysłano") || label.startsWith("wyslano") || label.startsWith("data")) header.date ??= value;
  });

  return {
    id,
    kind: "message",
    title: header.subject ?? "",
    author: header.sender ?? "",
    date: header.date ?? "",
    content: htmlToText(body.html() ?? ""),
  };
}
