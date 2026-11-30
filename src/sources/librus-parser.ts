import { createHash } from "node:crypto";
import * as cheerio from "cheerio";
import type { Notice } from "../types.js";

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

/** True when Synergia served its login page instead of the requested one (session expired). */
export function looksLikeLoginPage(html: string): boolean {
  const $ = cheerio.load(html);
  return $("table.decorated").length === 0 && ($("form[action*='loguj']").length > 0 || /portal\.librus\.pl\/rodzina/i.test(html));
}
