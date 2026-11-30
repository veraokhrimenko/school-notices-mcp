import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LibrusSource } from "../src/sources/librus.js";
import { UserFacingError } from "../src/types.js";

const announcementsHtml = readFileSync(new URL("./fixtures/ogloszenia.html", import.meta.url), "utf8");
const loginPageHtml = `<html><body><form action="https://synergia.librus.pl/loguj" method="post"></form></body></html>`;

const redirect = (location: string, cookies: string[] = []) =>
  new Response(null, { status: 302, headers: [["location", location], ...cookies.map((c): [string, string] => ["set-cookie", c])] });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/** A fake Librus that follows the real login sequence and checks cookies at every step. */
function fakeLibrus(password = "secret") {
  let session = "";
  let logins = 0;
  const requests: string[] = [];

  const fetchImpl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const response = route(url, init);
    // Real fetch sets response.url; fetch-cookie resolves relative redirects against it.
    Object.defineProperty(response, "url", { value: url.href });
    return response;
  };

  const route = (url: URL, init?: RequestInit): Response => {
    const method = init?.method ?? "GET";
    const cookie = new Headers(init?.headers).get("cookie") ?? "";
    const key = `${method} ${url.host}${url.pathname}`;
    requests.push(key);

    switch (key) {
      case "GET synergia.librus.pl/loguj/portalRodzina":
        return redirect("https://api.librus.pl/OAuth/Authorization?client_id=46&response_type=code&scope=mydata");
      case "GET api.librus.pl/OAuth/Authorization":
        return new Response("<form id='passwordForm'></form>", { headers: [["set-cookie", "oauth_state=abc; Path=/; Secure"]] });
      case "POST api.librus.pl/OAuth/Authorization": {
        if (!cookie.includes("oauth_state=abc")) return json({ status: "error", errors: [{ message: "Sesja wygasła" }] });
        const form = new URLSearchParams(String(init?.body));
        if (form.get("action") !== "login" || form.get("pass") !== password) {
          return json({ status: "error", errors: [{ message: "Nieprawidłowy login i/lub hasło." }] });
        }
        return json({ status: "ok", goTo: "/OAuth/Authorization/2FA?client_id=46" });
      }
      case "GET api.librus.pl/OAuth/Authorization/2FA":
        return redirect("https://synergia.librus.pl/loguj/przenies?code=xyz");
      case "GET synergia.librus.pl/loguj/przenies":
        session = `sess${++logins}`;
        return redirect("https://synergia.librus.pl/uczen/index", [
          `DZIENNIKSID=${session}; Path=/; Secure; HttpOnly`,
          `SDZIENNIKSID=s${logins}; Path=/; Secure`,
        ]);
      case "GET synergia.librus.pl/uczen/index":
        return new Response("<html>Witamy</html>");
      case "GET synergia.librus.pl/ogloszenia":
        return new Response(session && cookie.includes(`DZIENNIKSID=${session}`) ? announcementsHtml : loginPageHtml);
      default:
        return new Response("not found", { status: 404 });
    }
  };

  return {
    fetchImpl,
    requests,
    get logins() {
      return logins;
    },
    expireSession() {
      session = "expired";
    },
  };
}

describe("LibrusSource", () => {
  it("logs in through the OAuth flow and reads the announcements", async () => {
    const librus = fakeLibrus();
    const source = new LibrusSource({ login: "rodzic", password: "secret", fetch: librus.fetchImpl as typeof fetch });

    const notices = await source.fetchNotices();

    expect(notices.map((n) => n.title)).toEqual(["Zebranie z rodzicami klasy 3b", "Dzień wolny od zajęć"]);
    expect(librus.requests).toEqual([
      "GET synergia.librus.pl/loguj/portalRodzina",
      "GET api.librus.pl/OAuth/Authorization",
      "POST api.librus.pl/OAuth/Authorization",
      "GET api.librus.pl/OAuth/Authorization/2FA",
      "GET synergia.librus.pl/loguj/przenies",
      "GET synergia.librus.pl/uczen/index",
      "GET synergia.librus.pl/ogloszenia",
    ]);
  });

  it("reuses the session on the next call", async () => {
    const librus = fakeLibrus();
    const source = new LibrusSource({ login: "rodzic", password: "secret", fetch: librus.fetchImpl as typeof fetch });

    await source.fetchNotices();
    await source.fetchNotices();

    expect(librus.logins).toBe(1);
  });

  it("logs in again when the session has expired", async () => {
    const librus = fakeLibrus();
    const source = new LibrusSource({ login: "rodzic", password: "secret", fetch: librus.fetchImpl as typeof fetch });

    await source.fetchNotices();
    librus.expireSession();
    const notices = await source.fetchNotices();

    expect(notices).toHaveLength(2);
    expect(librus.logins).toBe(2);
  });

  it("reports the portal's message on a wrong password", async () => {
    const librus = fakeLibrus();
    const source = new LibrusSource({ login: "rodzic", password: "wrong", fetch: librus.fetchImpl as typeof fetch });

    const attempt = source.fetchNotices();
    await expect(attempt).rejects.toBeInstanceOf(UserFacingError);
    await expect(attempt).rejects.toThrow("Nieprawidłowy login i/lub hasło.");
  });
});
