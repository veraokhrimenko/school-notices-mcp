import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { FakeNotifier, FakeTranslator, makeService, notice } from "./helpers.js";

const notices = [notice("b", "2026-11-28"), notice("a", "2026-11-24"), notice("c", "2026-11-30")];

describe("NoticeService.checkAndNotify", () => {
  it("sends new notices oldest first and does not send them again", async () => {
    const { service, notifier } = await makeService(notices);

    const first = await service.checkAndNotify();
    const second = await service.checkAndNotify();

    expect(first).toMatchObject({ new_count: 3, sent: ["a", "b", "c"], remaining: 0, errors: [] });
    expect((notifier as FakeNotifier).sent).toHaveLength(3);
    expect((notifier as FakeNotifier).sent[0]).toContain("UK: Ogłoszenie a");
    expect(second).toMatchObject({ new_count: 0, sent: [] });
  });

  it("remembers what was sent across service instances (state file)", async () => {
    const { service, stateFile } = await makeService(notices);
    await service.checkAndNotify();

    const state = JSON.parse(await readFile(stateFile, "utf8"));
    expect(Object.keys(state.sent).sort()).toEqual(["a", "b", "c"]);
    expect(state.translations.a).toMatchObject({ title: "UK: Ogłoszenie a", model: "test-model" });
  });

  it("does not send or mark anything on a dry run", async () => {
    const { service, notifier } = await makeService(notices);

    const dry = await service.checkAndNotify({ dryRun: true });
    const real = await service.checkAndNotify();

    expect(dry).toMatchObject({ dry_run: true, new_count: 3, sent: [] });
    expect(dry.messages.map((m) => m.id)).toEqual(["a", "b", "c"]);
    expect(real.sent).toEqual(["a", "b", "c"]);
    expect((notifier as FakeNotifier).sent).toHaveLength(3);
  });

  it("translates each notice once and reuses the cached translation", async () => {
    const { service, translator } = await makeService(notices);

    await service.checkAndNotify({ dryRun: true });
    await service.checkAndNotify();

    expect((translator as FakeTranslator).calls.sort()).toEqual(["a", "b", "c"]);
  });

  it("respects max and leaves the rest for the next run", async () => {
    const { service } = await makeService(notices);

    const first = await service.checkAndNotify({ max: 2 });
    const second = await service.checkAndNotify({ max: 2 });

    expect(first).toMatchObject({ sent: ["a", "b"], remaining: 1 });
    expect(second).toMatchObject({ sent: ["c"], remaining: 0 });
  });

  it("keeps a failed notice as new and still sends the others", async () => {
    const translator = new FakeTranslator();
    translator.failFor.add("b");
    const { service } = await makeService(notices, { translator });

    const first = await service.checkAndNotify();
    translator.failFor.clear();
    const retry = await service.checkAndNotify();

    expect(first.sent).toEqual(["a", "c"]);
    expect(first.errors).toEqual([{ id: "b", title: "Ogłoszenie b", error: "translation failed" }]);
    expect(retry.sent).toEqual(["b"]);
  });

  it("refuses to run for real without Telegram, but allows a dry run", async () => {
    const { service } = await makeService(notices, { notifier: null });

    await expect(service.checkAndNotify()).rejects.toThrow(/Telegram is not configured/);
    await expect(service.checkAndNotify({ dryRun: true })).resolves.toMatchObject({ new_count: 3 });
  });
});

describe("NoticeService other operations", () => {
  it("lists newest first and flags what is new", async () => {
    const { service } = await makeService(notices);
    await service.checkAndNotify({ max: 1 }); // sends "a"

    const all = await service.listNotices();
    const fresh = await service.listNotices({ onlyNew: true });

    expect(all.map((n) => [n.id, n.is_new])).toEqual([
      ["c", true],
      ["b", true],
      ["a", false],
    ]);
    expect(fresh.map((n) => n.id)).toEqual(["c", "b"]);
  });

  it("returns a notice with its translation, or without when asked", async () => {
    const { service, translator } = await makeService(notices);

    const translated = await service.getNotice("a");
    const original = await service.getNotice("b", { translate: false });

    expect(translated.translation?.title).toBe("UK: Ogłoszenie a");
    expect(original.translation).toBeNull();
    expect((translator as FakeTranslator).calls).toEqual(["a"]);
  });

  it("explains how to find ids when a notice is not found", async () => {
    const { service } = await makeService(notices);
    await expect(service.getNotice("nope")).rejects.toThrow(/list_notices/);
  });

  it("explains that translation needs an API key", async () => {
    const { service } = await makeService(notices, { translator: null });
    await expect(service.getNotice("a")).rejects.toThrow(/ANTHROPIC_API_KEY/);
  });

  it("mark_all_as_sent makes only future notices count as new", async () => {
    const { service, source, notifier } = await makeService(notices);

    expect(await service.markAllAsSent()).toBe(3);
    source.notices = [...notices, notice("d", "2026-12-01")];
    const result = await service.checkAndNotify();

    expect(result.sent).toEqual(["d"]);
    expect((notifier as FakeNotifier).sent).toHaveLength(1);
  });
});
