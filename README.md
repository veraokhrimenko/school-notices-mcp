# school-notices-mcp

An MCP server for parents whose child attends a Polish school. It reads school announcements ("Ogłoszenia") and messages from teachers ("Wiadomości") from the **Librus Synergia** e-register, translates them from Polish into Ukrainian with the **Claude API**, and sends them to **Telegram**. Each one comes with a short summary of what the parent needs to do and by when.

Connect it to Claude Desktop, Claude Code or any other MCP client and ask "what's new at school?". The same logic also runs on a schedule: every day at 17:00 the day's announcements and every unread message arrive in Telegram on their own. With `CHILD_CLASS` set, only what concerns the child's class (or the whole school) is translated and sent.

```mermaid
flowchart LR
    L[Librus Synergia<br/>/ogloszenia, /wiadomosci] -->|HTML| S[LibrusSource<br/>login + parsing]
    D[demo-notices.json<br/>demo-messages.json] --> S2[DemoSource]
    S --> SVC[NoticeService]
    S2 --> SVC
    SVC <-->|PL → UK, cached| T[Claude API<br/>structured output]
    SVC <--> ST[(data/state.json<br/>sent, translations,<br/>opened messages)]
    SVC -->|HTML message| TG[Telegram Bot API]
    SVC --- MCP[MCP server, stdio<br/>6 tools]
    SVC --- CLI[CLI for launchd / cron<br/>check / list / messages / init]
```

## MCP tools

| Tool | What it does | Changes state |
|---|---|---|
| `list_notices` | Latest announcements (titles in Polish), newest first, with `id` and a "new" flag | no |
| `get_notice` | Full text of one announcement in Polish plus its Ukrainian translation and summary (`translate: false` returns only the original) | translation cache only |
| `list_messages` | Received messages (subjects in Polish), newest first, with `id`, an "unread in Librus" flag, an attachment flag and a "new" flag. Does not open them | no |
| `get_message` | Opens one message: full text in Polish plus its Ukrainian translation and summary. Librus then shows the message as read | marks it read in Librus |
| `check_and_notify` | Translates and sends to Telegram, oldest first: the recent announcements not sent yet (by default from today and yesterday, see `max_age_days`) and every message that is unread in Librus, whatever its date (`include_messages: false` leaves messages out). With `CHILD_CLASS` set, items meant only for other classes are left out (`class_filter: false` turns this off). Marks each one as sent. With `dry_run: true` it only shows what it would send | yes |
| `mark_all_as_sent` | Marks every announcement and message currently on the portal as sent (without opening messages), so only future ones are delivered | yes |

Each tool lives in its own file, `src/tools/<tool_name>.ts`. Every tool returns text for the model and `structuredContent` matching an `outputSchema`, and carries annotations (`readOnlyHint` and so on). Failures such as a wrong password, a missing key or a message Telegram rejected come back as `isError` results with an explanation, and the server keeps running.

## Quick start (demo mode, no Librus account)

Requires Node.js 22.12 or newer (see `.nvmrc`).

```bash
npm install
npm run build
cp .env.example .env
```

Without `LIBRUS_LOGIN` the server uses the demo data in `fixtures/demo-notices.json` and `fixtures/demo-messages.json`: five typical announcements and three messages (two unread) from a Polish school. Add `ANTHROPIC_API_KEY` to `.env` for translation, and the Telegram settings (below) for sending.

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
| `CHILD_CLASS` | The child's class, e.g. `1` or `1b`. When set, only items that concern this class, its grade or the whole school are translated and sent. Unset: everything is sent |
| `NOTIFY_MAX_AGE_DAYS` | Send only announcements from the last N days: `0` = today, `1` = today and yesterday (default), `all` = no limit. Unread messages are sent whatever their date |
| `STATE_FILE` | State file, default `data/state.json` |

### Telegram

1. Send `/newbot` to [@BotFather](https://t.me/BotFather) and copy the token.
2. Send any message to your new bot.
3. Open `https://api.telegram.org/bot<TOKEN>/getUpdates`: the number in `"chat":{"id": ...}` is your `TELEGRAM_CHAT_ID`.

## Scheduled delivery: every day at 17:00

An MCP server only acts when a client calls one of its tools. For automatic notifications there is a CLI that runs the same logic:

```bash
node dist/cli.js check --dry-run        # preview what would be sent
node dist/cli.js check                  # translate and send today's and yesterday's announcements + unread messages
node dist/cli.js check --days 0         # announcements: only today's
node dist/cli.js check --no-messages    # announcements only
node dist/cli.js list --new             # announcements not sent yet
node dist/cli.js messages --unread      # unread messages (does not open them)
node dist/cli.js filter                 # what the class filter would send or leave out (sends and opens nothing)
```

`check` sends only announcements from the last `NOTIFY_MAX_AGE_DAYS` days (default 1: today and yesterday) that were not sent before, so there is no backlog of old announcements. Messages work differently: every message that is unread in Librus and was not sent before is delivered, whatever its date. Librus shows only the publication date, not the time. Run daily at 17:00, this means: everything published today, plus yesterday's announcements that appeared after yesterday's run (the earlier ones are already marked as sent).

On macOS, schedule it with launchd, which also runs a missed job when the Mac wakes up. Save this as `~/Library/LaunchAgents/local.school-notices.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>local.school-notices</string>
  <key>WorkingDirectory</key><string>/absolute/path/to/school-notices-mcp</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/you/.nvm/versions/node/v24.11.1/bin/node</string>
    <string>dist/cli.js</string>
    <string>check</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>17</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>/absolute/path/to/school-notices-mcp/data/check.log</string>
  <key>StandardErrorPath</key><string>/absolute/path/to/school-notices-mcp/data/check.log</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.school-notices.plist
```

On Linux, or with cron on macOS (cron skips the run if the machine is asleep at 17:00):

```cron
0 17 * * * cd /absolute/path/to/school-notices-mcp && /path/to/node dist/cli.js check >> data/check.log 2>&1
```

The MCP server and the scheduled run share `data/state.json`, so an announcement sent by one is never sent again by the other. `node dist/cli.js init` marks everything currently published as sent, if you ever want to start from a clean slate.

## Only what concerns your child's class

Many announcements are for other grades: contests for grades 4–8, secondary-school fairs for 8th graders, trips of other classes. With `CHILD_CLASS=1` (or `1b`), every candidate is first checked by Claude, in a short separate request, before anything is translated:

- **Sent:** items for the whole school, all pupils or all parents; for a range of grades that includes the child's ("klasy I–III", "edukacja wczesnoszkolna"); for the child's grade or class.
- **Left out:** items clearly meant only for other grades or classes.
- **When it is unclear, the item is sent.** Missing something important is worse than one extra message. If the check itself fails, the item is sent too, and the failure is reported.
- **Messages are judged by subject and sender only**, before they are opened, so a message that is left out stays unread in Librus and you can still see it there.
- Each decision is cached in `data/state.json` per class, so an item is checked (and paid for) once; changing `CHILD_CLASS` checks items again. Left-out items are not translated, which also saves money.

`node dist/cli.js filter` shows what the filter keeps and leaves out right now, with the audience Claude saw for each item, without translating, sending or opening anything. Every `check` lists the left-out items in `data/check.log`.

## Messages (Wiadomości)

- **Finding unread messages.** The inbox list (`/wiadomosci/1/5`, all pages) shows unread messages in bold. Reading the list does not change anything in Librus, so `list_messages` and the start of every `check` leave messages untouched.
- **Opening a message marks it as read.** To get a message's text the server has to open it, exactly like a browser. Librus then shows it as read, and the sender sees that it was read. This happens only for messages that are about to be sent to Telegram (or that you open with `get_message`).
- **Nothing gets lost.** Because opening a message makes it "read", the server stores every message it opened for delivery in `data/state.json` until it has been sent. A dry run or a failed translation or send therefore never drops a message: the next run still delivers it.
- **Attachments** are not downloaded. The Telegram message says when a message has one, so you can open it in Librus.

## How Librus access works

Librus has no public API for parents, so `LibrusSource` does what the browser does. The open-source clients [librus-apix](https://github.com/RustySnek/librus-apix) and [librus-api](https://github.com/Mati365/librus-api) work the same way:

1. `GET synergia.librus.pl/loguj/portalRodzina` redirects to the OAuth form on `api.librus.pl`.
2. `POST api.librus.pl/OAuth/Authorization?client_id=46` with the fields `action=login`, `login`, `pass`. The response is JSON `{status, goTo}`.
3. `GET` the `goTo` address (or `/OAuth/Authorization/2FA`) redirects back to Synergia, which sets the session cookies `DZIENNIKSID` and `SDZIENNIKSID`.
4. `GET synergia.librus.pl/ogloszenia` and parse the HTML: each announcement is a `table.decorated` with a title, author, date and text.
5. Messages: `GET synergia.librus.pl/wiadomosci/1/5` lists the inbox (50 per page; further pages are a `POST` with `numer_strony105=<page>`). Each row links to `/wiadomosci/1/5/<id>/f0`, whose page holds the sender, subject, date and the text in `.container-message-content`.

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

77 tests, none of which touch the network:

- **Librus parser:** announcements with `<br>` and `<p>`, HTML entities, the positional fallback and an empty page; the inbox (unread in bold, attachments, page count, empty inbox) and a message page.
- **Librus login:** a fake Librus that follows the whole OAuth redirect chain and checks cookies at every step; also session reuse, logging in again after the session expires, a wrong password, and reading a two-page inbox and a message.
- **Messages:** every unread message is sent whatever its date, nothing twice, a dry run or a failed translation never loses a message that was already opened, only the messages about to be sent are opened, announcements still go out when the inbox fails.
- **`NoticeService`:** sending order, no duplicates, dry run, translation cache, the `max` limit, partial failures, `mark_all_as_sent`.
- **Date window:** only today's and yesterday's announcements by default, per-run overrides, the daily 17:00 scenario across two days, dates with a time and dates in an unknown format.
- **Telegram:** formatting and escaping, splitting long messages, errors that never leak the token.
- **Translator:** the request sent to the Claude API, refusal handling.
- **Class filter:** only items for the child's class are sent and translated, a message is judged by its subject and a left-out one is never opened, decisions are cached and re-checked when the class changes, a failed check sends the item anyway, the preview changes nothing; the request sent to Claude for an announcement and for a message.
- **MCP server:** a real MCP client over `InMemoryTransport`, covering the tool list, schemas, calls for announcements and messages, errors and argument validation.

## Project layout

```
src/
  index.ts            MCP server entry point (stdio)
  server.ts           creates the MCP server and registers the tools
  tools/
    list_notices.ts       list_notices tool
    get_notice.ts         get_notice tool
    list_messages.ts      list_messages tool
    get_message.ts        get_message tool
    check_and_notify.ts   check_and_notify tool
    mark_all_as_sent.ts   mark_all_as_sent tool
    shared.ts             logging and error handling for tools
  cli.ts              CLI for launchd / cron: check / list / messages / init
  app.ts              builds the dependencies from the configuration
  config.ts           environment variables + .env
  service.ts          logic: listing, translation, sending, state
  translator.ts       PL → UK translation with the Claude API
  relevance.ts        does an item concern the child's class? (Claude API)
  claude-errors.ts    readable Claude API errors
  store.ts            data/state.json
  sources/librus.ts   Librus Synergia login, announcements, inbox, messages
  sources/librus-parser.ts  parsers for the announcements, inbox and message pages
  sources/demo.ts     demo source backed by JSON
  notifiers/telegram.ts     Telegram Bot API
fixtures/demo-notices.json  demo announcements
fixtures/demo-messages.json demo messages (two unread)
tests/                      vitest
```

## Possible next steps

- Other Librus sections: homework, timetable, grades.
- Downloading attachments of messages.
- Other sources (eduVULCAN, a school website): implement the `NoticeSource` interface.
- Running in Docker or GitHub Actions with persistent state.
