import makeFetchCookie from "fetch-cookie";
import { CookieJar } from "tough-cookie";
import { type MessageListItem, type Notice, type NoticeSource, UserFacingError } from "../types.js";
import { looksLikeLoginPage, parseAnnouncementsHtml, parseInboxHtml, parseMessageHtml } from "./librus-parser.js";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/** The inbox shows 50 messages per page; reading more than this many pages per run is never needed. */
const MAX_INBOX_PAGES = 5;

export interface LibrusOptions {
  login: string;
  password: string;
  /** Injected in tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  synergiaUrl?: string;
  apiUrl?: string;
}

/**
 * Reads announcements ("Ogłoszenia") and received messages ("Wiadomości") from Librus Synergia.
 *
 * Librus has no public API for parents, so this follows the same flow as the browser
 * (and as the open-source clients librus-apix and librus-api):
 *   1. GET  synergia /loguj/portalRodzina   -> redirects to the api.librus.pl OAuth login form
 *   2. POST api /OAuth/Authorization?client_id=46  (action=login, login, pass) -> JSON {status, goTo}
 *   3. GET  the continuation (goTo or /OAuth/Authorization/2FA) -> redirects back to Synergia,
 *      which sets the DZIENNIKSID / SDZIENNIKSID session cookies
 *   4. GET  synergia /ogloszenia, /wiadomosci/1/5 (inbox) or /wiadomosci/1/5/<id>/f0 (one message)
 *      and parse the HTML
 */
export class LibrusSource implements NoticeSource {
  readonly name = "librus";
  private readonly synergia: string;
  private readonly api: string;
  private readonly baseFetch: typeof fetch;
  private jar = new CookieJar();
  private http: ReturnType<typeof makeFetchCookie<string | URL | Request, RequestInit, Response>>;
  private loggedIn = false;

  constructor(private readonly options: LibrusOptions) {
    this.synergia = options.synergiaUrl ?? "https://synergia.librus.pl";
    this.api = options.apiUrl ?? "https://api.librus.pl";
    this.baseFetch = options.fetch ?? fetch;
    this.http = makeFetchCookie(this.baseFetch, this.jar);
  }

  async fetchNotices(): Promise<Notice[]> {
    return parseAnnouncementsHtml(await this.getPage("/ogloszenia", "the announcements page"));
  }

  /** Lists received messages (all inbox pages, up to MAX_INBOX_PAGES) without opening any of them. */
  async listMessages(): Promise<MessageListItem[]> {
    const first = parseInboxHtml(await this.getPage("/wiadomosci/1/5", "the inbox"));
    const messages = [...first.messages];
    for (let page = 2; page <= Math.min(first.pages, MAX_INBOX_PAGES); page++) {
      // The inbox pager posts the page number back to the same address.
      const html = await this.getPage("/wiadomosci/1/5", "the inbox", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ numer_strony105: String(page), porcjowanie_pojemnik105: "105" }),
      });
      messages.push(...parseInboxHtml(html).messages);
    }
    return messages;
  }

  /** Opens one received message. Librus marks it as read, as it does when you open it in the browser. */
  async getMessage(id: string): Promise<Notice> {
    const librusId = /^msg-(\d+)$/.exec(id)?.[1];
    if (!librusId) throw new UserFacingError(`"${id}" is not a message id (expected msg-<number>).`);
    const html = await this.getPage(`/wiadomosci/1/5/${librusId}/f0`, "the message");
    try {
      return parseMessageHtml(html, id);
    } catch (error) {
      throw new UserFacingError(`Librus: could not read message ${id}: ${(error as Error).message}.`);
    }
  }

  /** Fetches a Synergia page, logging in first, and once more if the session has expired. */
  private async getPage(path: string, what: string, init: RequestInit = {}): Promise<string> {
    if (!this.loggedIn) await this.login();
    let html = await this.request(path, what, init);
    if (looksLikeLoginPage(html)) {
      this.resetSession();
      await this.login();
      html = await this.request(path, what, init);
      if (looksLikeLoginPage(html)) {
        throw new UserFacingError(`Librus: could not open ${what} after logging in.`);
      }
    }
    return html;
  }

  private async request(path: string, what: string, init: RequestInit): Promise<string> {
    const res = await this.http(`${this.synergia}${path}`, {
      ...init,
      headers: this.headers({ Referer: `${this.synergia}/uczen/index`, ...(init.headers as Record<string, string>) }),
    });
    if (!res.ok) {
      throw new UserFacingError(`Librus: ${what} returned HTTP ${res.status}.`);
    }
    return res.text();
  }

  private resetSession(): void {
    this.jar = new CookieJar();
    this.http = makeFetchCookie(this.baseFetch, this.jar);
    this.loggedIn = false;
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { "User-Agent": USER_AGENT, "Accept-Language": "pl-PL,pl;q=0.9", ...extra };
  }

  private async login(): Promise<void> {
    const loginUrl = `${this.api}/OAuth/Authorization?client_id=46`;

    // 1. Open the login form; this sets the OAuth cookies on api.librus.pl.
    const entry = await this.http(`${this.synergia}/loguj/portalRodzina`, {
      headers: this.headers({ Referer: "https://portal.librus.pl/" }),
    });
    await entry.arrayBuffer();
    if (entry.status >= 500) {
      throw new UserFacingError(`Librus is unavailable (HTTP ${entry.status}), possibly for maintenance. Try again later.`);
    }

    // 2. Submit the credentials the way the login form's JavaScript does.
    const response = await this.http(loginUrl, {
      method: "POST",
      headers: this.headers({
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Accept: "application/json, text/javascript, */*; q=0.01",
        "X-Requested-With": "XMLHttpRequest",
        Origin: this.api,
        Referer: loginUrl,
      }),
      body: new URLSearchParams({ action: "login", login: this.options.login, pass: this.options.password }),
    });
    const body = await response.text();
    let result: { status?: string; goTo?: string; errors?: { message?: string }[] } = {};
    try {
      result = JSON.parse(body);
    } catch {
      // Not JSON: fall through to the cookie check below, which reports the failure.
    }
    if (result.status === "error") {
      const reason = result.errors?.[0]?.message ?? "wrong login or password";
      throw new UserFacingError(`Librus rejected the login: ${reason}`);
    }

    // 3. Follow the continuation back to Synergia, which sets the session cookies.
    const next = result.goTo ? new URL(result.goTo, this.api).toString() : `${this.api}/OAuth/Authorization/2FA?client_id=46`;
    const finish = await this.http(next, { headers: this.headers({ Referer: loginUrl }) });
    await finish.arrayBuffer();

    const cookies = await this.jar.getCookies(this.synergia);
    if (!cookies.some((c) => c.key === "DZIENNIKSID")) {
      throw new UserFacingError(
        "Librus: the login did not complete (no DZIENNIKSID session cookie). Check the login and password; " +
          "accounts with two-factor authentication cannot log in automatically.",
      );
    }
    this.loggedIn = true;
  }
}
