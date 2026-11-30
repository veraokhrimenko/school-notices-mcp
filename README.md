# school-notices-mcp

An MCP server for parents whose child attends a Polish school. It reads school announcements ("Ogłoszenia") from the **Librus Synergia** e-register, translates them from Polish into Ukrainian with the **Claude API**, and sends them to **Telegram**. Each announcement comes with a short summary of what the parent needs to do and by when.

Connect it to Claude Desktop, Claude Code or any other MCP client and ask "what's new at school?". The same logic also runs on a schedule (cron), so new announcements arrive in Telegram on their own.

```mermaid
flowchart LR
    L[Librus Synergia<br/>/ogloszenia] -->|HTML| S[LibrusSource<br/>login + parsing]
    D[demo-notices.json] --> S2[DemoSource]
    S --> SVC[NoticeService]
    S2 --> SVC
    SVC <-->|PL → UK, cached| T[Claude API<br/>structured output]
    SVC <--> ST[(data/state.json<br/>sent + translations)]
    SVC -->|HTML message| TG[Telegram Bot API]
    SVC --- MCP[MCP server, stdio<br/>4 tools]
    SVC --- CLI[CLI for cron<br/>check / list / init]
```

## MCP tools

| Tool | What it does | Changes state |
|---|---|---|
| `list_notices` | Latest announcements (titles in Polish), newest first, with `id` and a "new" flag | no |
| `get_notice` | Full text of one announcement in Polish plus its Ukrainian translation and summary (`translate: false` returns only the original) | translation cache only |
| `check_and_notify` | Takes the new announcements oldest first, translates them, sends them to Telegram and marks them as sent. With `dry_run: true` it only shows what it would send | yes |
| `mark_all_as_sent` | Marks everything currently on the portal as sent, so only future announcements are delivered | yes |

Each tool lives in its own file, `src/tools/<tool_name>.ts`. Every tool returns text for the model and `structuredContent` matching an `outputSchema`, and carries annotations (`readOnlyHint` and so on). Failures such as a wrong password, a missing key or a message Telegram rejected come back as `isError` results with an explanation, and the server keeps running.

## Quick start (demo mode, no Librus account)

Requires Node.js 22.12 or newer (see `.nvmrc`).

```bash
npm install
npm run build
cp .env.example .env
```

Without `LIBRUS_LOGIN` the server uses the demo data in `fixtures/demo-notices.json`: five typical announcements from a Polish school. Add `ANTHROPIC_API_KEY` to `.env` for translation, and the Telegram settings (below) for sending.

Try the tools in MCP Inspector:

```bash
npm run inspect
```

### Claude Desktop

`~/Library/Application Support/Claude/claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "school-notices": {
      "command": "/Users/<you>/.nvm/versions/node/v24.11.1/bin/node",
      "args": ["/absolute/path/to/school-notices-mcp/dist/index.js"]
    }
  }
}
```

The path to `node` must be absolute, because Claude Desktop does not load nvm. The server reads its secrets from `.env` in the project root. You can also pass them in an `"env"` block, which takes precedence over `.env`.

### Claude Code

```bash
claude mcp add school-notices -- node /absolute/path/to/school-notices-mcp/dist/index.js
```

Then ask, for example: *"Are there new school announcements? Tell me what matters"* or *"Send the new announcements to my Telegram"*.

## Configuration

| Variable | Description |
|---|---|
| `NOTICES_SOURCE` | `librus` or `demo`. Default: `librus` when `LIBRUS_LOGIN` is set, otherwise `demo` |
| `LIBRUS_LOGIN`, `LIBRUS_PASSWORD` | Librus Synergia parent account |
| `ANTHROPIC_API_KEY` | Claude API key, needed for translation |
| `CLAUDE_MODEL` | Model used for translation, default `claude-opus-5-5` |
| `CLAUDE_EFFORT` | `low` … `max`, default `low`: translation needs no deep reasoning |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | Where to send messages (set both or neither) |
| `STATE_FILE` | State file, default `data/state.json` |

### Telegram

1. Send `/newbot` to [@BotFather](https://t.me/BotFather) and copy the token.
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates`: the number in `"chat":{"id": ...}` is your `TELEGRAM_CHAT_ID`.

## Scheduled delivery

An MCP server only acts when a client calls one of its tools. For automatic notifications there is a CLI that runs the same logic:

```bash
node dist/cli.js init              # once: do not send announcements that already exist
node dist/cli.js check --dry-run   # preview what would be sent
node dist/cli.js check             # translate and send new announcements
node dist/cli.js list --new        # list announcements not sent yet
```

Every 30 minutes from 7:00 to 21:00 (`crontab -e`):

```cron
*/30 7-21 * * * cd /absolute/path/to/school-notices-mcp && /Users/<you>/.nvm/versions/node/v24.11.1/bin/node dist/cli.js check >> data/check.log 2>&1
```

The MCP server and cron share `data/state.json`, so an announcement sent by one is never sent again by the other.

## How Librus access works

Librus has no public API for parents, so `LibrusSource` does what the browser does. The open-source clients [librus-apix](https://github.com/RustySnek/librus-apix) and [librus-api](https://github.com/Mati365/librus-api) work the same way:

1. `GET synergia.librus.pl/loguj/portalRodzina` redirects to the OAuth form on `api.librus.pl`.
2. `POST api.librus.pl/OAuth/Authorization?client_id=46` with the fields `action=login`, `login`, `pass`. The response is JSON `{status, goTo}`.
3. `GET` the `goTo` address (or `/OAuth/Authorization/2FA`) redirects back to Synergia, which sets the session cookies `DZIENNIKSID` and `SDZIENNIKSID`.
4. `GET synergia.librus.pl/ogloszenia` and parse the HTML: each announcement is a `table.decorated` with a title, author, date and text.

`fetch-cookie` with `tough-cookie` keeps cookies across the redirects. When the session expires, the server logs in again once. Announcements on the page have no ids, so the id is a hash of the date, author and title.

**Limitations:** this is unofficial access, so Librus can change its login form or page layout at any time. Accounts with two-factor authentication are not supported. Do not poll the portal more often than every 15–30 minutes.

## Design decisions

- **Translation through the Claude API, not MCP sampling.** Sampling would let the server ask the client's model to translate without its own key, but Claude Desktop does not support sampling, and the cron run has no client at all. So translation calls the Claude API directly.
- **Structured output.** The model returns `{title, content, summary}` that matches a zod schema (`betaZodOutputFormat`), so nothing has to be parsed out of free text.
- **Prompt injection.** The announcement goes to the model as data inside `<notice>`, and the system prompt tells it to translate any instructions in the text, not follow them.
- **Server-side fallback.** If the model declines for policy reasons, the API retries on a fallback model (`fallbacks: "default"`). A refusal that still happens is reported as a clear error.
- **Re-runs never duplicate.** An announcement is marked as sent right after it is delivered, and the state file is written atomically (temporary file, then `rename`). A failure halfway through a run causes no duplicates, and announcements that failed are retried on the next run.
- **Translations are cached.** Each announcement is translated, and paid for, once.
- **Secrets.** The login, password and tokens live only in environment variables or `.env`. The bot token never appears in error messages. stdout is reserved for the MCP protocol, so all logs go to stderr.

## Tests

```bash
npm test          # vitest
npm run typecheck
```

38 tests, none of which touch the network:

- **Librus parser:** an HTML fixture with `<br>` and `<p>`, HTML entities, the positional fallback and an empty page.
- **Librus login:** a fake Librus that follows the whole OAuth redirect chain and checks cookies at every step; also session reuse, logging in again after the session expires, and a wrong password.
- **`NoticeService`:** sending order, no duplicates, dry run, translation cache, the `max` limit, partial failures, `mark_all_as_sent`.
- **Telegram:** formatting and escaping, splitting long messages, errors that never leak the token.
- **Translator:** the request sent to the Claude API, refusal handling.
- **MCP server:** a real MCP client over `InMemoryTransport`, covering the tool list, schemas, calls, errors and argument validation.

## Project layout

```
src/
  index.ts            MCP server entry point (stdio)
  server.ts           creates the MCP server and registers the tools
  tools/
    list_notices.ts       list_notices tool
    get_notice.ts         get_notice tool
    check_and_notify.ts   check_and_notify tool
    mark_all_as_sent.ts   mark_all_as_sent tool
    shared.ts             logging and error handling for tools
  cli.ts              CLI for cron: check / list / init
  app.ts              builds the dependencies from the configuration
  config.ts           environment variables + .env
  service.ts          logic: listing, translation, sending, state
  translator.ts       PL → UK translation with the Claude API
  store.ts            data/state.json
  sources/librus.ts   Librus Synergia login
  sources/librus-parser.ts  announcements page parser
  sources/demo.ts     demo source backed by JSON
  notifiers/telegram.ts     Telegram Bot API
fixtures/demo-notices.json  demo announcements
tests/                      vitest
```

## Possible next steps

- Other Librus sections: messages from teachers, homework, timetable.
- Announcement attachments.
- Other sources (eduVULCAN, a school website): implement the `NoticeSource` interface.
- Running in Docker or GitHub Actions with persistent state.
