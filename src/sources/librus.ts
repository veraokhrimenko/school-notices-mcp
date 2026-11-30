import makeFetchCookie from "fetch-cookie";
import { CookieJar } from "tough-cookie";
import { type Notice, type NoticeSource, UserFacingError } from "../types.js";
import { looksLikeLoginPage, parseAnnouncementsHtml } from "./librus-parser.js";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export interface LibrusOptions {
  login: string;
  password: string;
  /** Injected in tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  synergiaUrl?: string;
  apiUrl?: string;
}

/**
 * Reads announcements ("Ogłoszenia") from Librus Synergia.
 *
 * Librus has no public API for parents, so this follows the same flow as the browser
 * (and as the open-source clients librus-apix and librus-api):
 *   1. GET  synergia /loguj/portalRodzina   -> redirects to the api.librus.pl OAuth login form
 *   2. POST api /OAuth/Authorization?client_id=46  (action=login, login, pass) -> JSON {status, goTo}
 *   3. GET  the continuation (goTo or /OAuth/Authorization/2FA) -> redirects back to Synergia,
 *      which sets the DZIENNIKSID / SDZIENNIKSID session cookies
 *   4. GET  synergia /ogloszenia and parse the HTML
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
    if (!this.loggedIn) await this.login();

    let html = await this.getAnnouncementsPage();
    if (looksLikeLoginPage(html)) {
      // The session expired between calls: log in again once.
      this.resetSession();
      await this.login();
      html = await this.getAnnouncementsPage();
      if (looksLikeLoginPage(html)) {
        throw new UserFacingError("Librus: could not open the announcements page after logging in.");
      }
    }
    return parseAnnouncementsHtml(html);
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

  private async getAnnouncementsPage(): Promise<string> {
    const res = await this.http(`${this.synergia}/ogloszenia`, {
      headers: this.headers({ Referer: `${this.synergia}/uczen/index` }),
    });
    if (!res.ok) {
      throw new UserFacingError(`Librus: the announcements page returned HTTP ${res.status}.`);
    }
    return res.text();
  }
}
