import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { FakeNotifier, FakeTranslator, makeService, message, notice } from "./helpers.js";

const at17 = (day: number) => new Date(2026, 10, day, 17, 0).getTime();

describe("check_and_notify with messages", () => {
  it("sends every unread message, whatever its date, and skips read ones", async () => {
    const { service, source, notifier } = await makeService([], {
      maxAgeDays: 1,
      now: () => at17(30),
      messages: [message(3, "2026-11-30 12:20:32"), message(2, "2026-10-01 08:00:00"), message(1, "2026-11-29 09:00:00", false)],
    });

    const result = await service.checkAndNotify();

    // Oldest first; the October one is sent too: the date window applies to announcements only.
    expect(result).toMatchObject({ new_messages: 2, sent: ["msg-2", "msg-3"], skipped_old: 0 });
    expect(source.opened).toEqual(["msg-2", "msg-3"]);
    expect((notifier as FakeNotifier).sent[0]).toMatch(/^✉️ <b>UK: Wiadomość 2<\/b>/);
  });

  it("does not send a message twice", async () => {
    const { service } = await makeService([], { messages: [message(3, "2026-11-30 12:20:32")] });

    await service.checkAndNotify();
    const second = await service.checkAndNotify();

    expect(second).toMatchObject({ new_messages: 0, sent: [] });
  });

  it("keeps a message opened on a dry run, so the real run still sends it although Librus now shows it as read", async () => {
    const { service, source, stateFile } = await makeService([], { messages: [message(3, "2026-11-30 12:20:32")] });

    const dry = await service.checkAndNotify({ dryRun: true });
    expect(source.messages[0]!.unread).toBe(false); // opened -> read in "Librus"
    expect(JSON.parse(await readFile(stateFile, "utf8")).pendingMessages["msg-3"]).toBeDefined();

    const real = await service.checkAndNotify();

    expect(dry.sent).toEqual([]);
    expect(real.sent).toEqual(["msg-3"]);
    expect(source.opened).toEqual(["msg-3"]); // the stored copy was used, not opened again
    expect(JSON.parse(await readFile(stateFile, "utf8")).pendingMessages).toEqual({});
  });

  it("keeps a message whose translation failed and retries it on the next run", async () => {
    const translator = new FakeTranslator();
    translator.failFor.add("msg-3");
    const { service } = await makeService([], { translator, messages: [message(3, "2026-11-30 12:20:32")] });

    const first = await service.checkAndNotify();
    translator.failFor.clear();
    const retry = await service.checkAndNotify();

    expect(first.errors).toEqual([{ id: "msg-3", title: "Wiadomość 3", error: "translation failed" }]);
    expect(retry.sent).toEqual(["msg-3"]);
  });

  it("opens only the messages it is about to send (max)", async () => {
    const { service, source } = await makeService([], {
      messages: [message(3, "2026-11-30 12:00:00"), message(2, "2026-11-29 12:00:00"), message(1, "2026-11-28 12:00:00")],
    });

    const result = await service.checkAndNotify({ max: 1 });

    expect(result).toMatchObject({ sent: ["msg-1"], remaining: 2 });
    expect(source.opened).toEqual(["msg-1"]);
  });

  it("sends announcements and messages together, oldest first", async () => {
    const { service } = await makeService([notice("a", "2026-11-29"), notice("b", "2026-11-30")], {
      messages: [message(3, "2026-11-29 18:42:10")],
    });

    const result = await service.checkAndNotify();

    expect(result).toMatchObject({ new_announcements: 2, new_messages: 1, sent: ["a", "msg-3", "b"] });
  });

  it("can leave messages out", async () => {
    const { service, source } = await makeService([notice("a", "2026-11-30")], { messages: [message(3, "2026-11-30 12:00:00")] });

    const result = await service.checkAndNotify({ includeMessages: false });

    expect(result.sent).toEqual(["a"]);
    expect(source.opened).toEqual([]);
  });

  it("still sends announcements when the inbox cannot be read", async () => {
    const { service, source } = await makeService([notice("a", "2026-11-30")], { messages: [message(3, "2026-11-30 12:00:00")] });
    source.failInbox = true;

    const result = await service.checkAndNotify();

    expect(result.sent).toEqual(["a"]);
    expect(result.errors).toEqual([{ id: "inbox", title: "Messages", error: "inbox unavailable" }]);
  });

  it("mark_all_as_sent covers messages without opening them", async () => {
    const { service, source } = await makeService([notice("a", "2026-11-30")], { messages: [message(3, "2026-11-30 12:00:00")] });

    expect(await service.markAllAsSent()).toBe(2);
    expect((await service.checkAndNotify()).sent).toEqual([]);
    expect(source.opened).toEqual([]);
  });
});

describe("listMessages / getMessage", () => {
  it("lists newest first, filters unread, and does not open anything", async () => {
    const { service, source } = await makeService([], {
      messages: [message(1, "2026-11-28 12:00:00", false), message(2, "2026-11-30 12:00:00"), message(3, "2026-11-29 12:00:00")],
    });

    expect((await service.listMessages()).map((m) => m.id)).toEqual(["msg-2", "msg-3", "msg-1"]);
    expect((await service.listMessages({ onlyUnread: true })).map((m) => m.id)).toEqual(["msg-2", "msg-3"]);
    expect(source.opened).toEqual([]);
  });

  it("explains when the source has no messages", async () => {
    const { service, source } = await makeService([]);
    (source as { listMessages?: unknown }).listMessages = undefined;
    await expect(service.listMessages()).rejects.toThrow(/has no messages/);
  });
});
