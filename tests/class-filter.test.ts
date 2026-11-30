import { describe, expect, it } from "vitest";
import { FakeNotifier, FakeRelevanceChecker, FakeTranslator, makeService, message, notice } from "./helpers.js";

async function setup(childClass = "1") {
  const checker = new FakeRelevanceChecker();
  const translator = new FakeTranslator();
  const ctx = await makeService(
    [notice("school", "2026-11-29", "Dzień wolny"), notice("fair", "2026-11-30", "Targi szkół średnich dla klas 8")],
    {
      translator,
      relevance: { checker, childClass },
      messages: [message(1, "2026-11-30 10:00:00"), message(2, "2026-11-30 11:00:00")],
    },
  );
  return { ...ctx, checker, translator };
}

describe("class filter", () => {
  it("sends only items that concern the child's class and lists the rest", async () => {
    const { service, checker, translator, notifier } = await setup();
    checker.otherClasses.add("fair").add("msg-2");

    const result = await service.checkAndNotify();

    expect(result.sent).toEqual(["school", "msg-1"]);
    expect(result.skipped_other_classes).toEqual([
      { id: "fair", title: "Targi szkół średnich dla klas 8", audience: "grades 7-8" },
      { id: "msg-2", title: "Wiadomość 2", audience: "grades 7-8" },
    ]);
    expect(translator.calls.sort()).toEqual(["msg-1", "school"]); // left-out items are not translated (not paid for)
    expect((notifier as FakeNotifier).sent).toHaveLength(2);
  });

  it("judges a message by its subject only and does not open a left-out one, so it stays unread in Librus", async () => {
    const { service, checker, source } = await setup();
    checker.otherClasses.add("msg-2");

    await service.checkAndNotify();

    const messageInput = checker.calls.find((c) => c.id === "msg-2");
    expect(messageInput).toEqual({ id: "msg-2", kind: "message", title: "Wiadomość 2", author: "Anna Kowalska" });
    expect(source.opened).toEqual(["msg-1"]);
    expect(source.messages.find((m) => m.id === "msg-2")?.unread).toBe(true);
  });

  it("gives the checker the full text of an announcement", async () => {
    const { service, checker } = await setup();
    await service.checkAndNotify();
    expect(checker.calls.find((c) => c.id === "fair")).toMatchObject({ kind: "announcement", content: "Treść ogłoszenia fair." });
  });

  it("checks each item once and reuses the decision on the next runs", async () => {
    const { service, checker } = await setup();
    checker.otherClasses.add("fair");

    await service.checkAndNotify();
    const second = await service.checkAndNotify();

    expect(checker.calls.map((c) => c.id).sort()).toEqual(["fair", "msg-1", "msg-2", "school"]);
    expect(second.skipped_other_classes.map((s) => s.id)).toEqual(["fair"]);
  });

  it("checks again when the class changes", async () => {
    const first = await setup("1");
    await first.service.checkAndNotify({ dryRun: true });
    const callsFor1 = first.checker.calls.length;

    const { NoticeService } = await import("../src/service.js");
    const { StateStore } = await import("../src/store.js");
    const checker2 = new FakeRelevanceChecker();
    const service2 = new NoticeService({
      source: first.source,
      translator: first.translator,
      notifier: first.notifier,
      store: new StateStore(first.stateFile),
      model: "test-model",
      cacheTtlMs: 0,
      relevance: { checker: checker2, childClass: "2" },
    });
    await service2.checkAndNotify({ dryRun: true });

    expect(callsFor1).toBeGreaterThan(0);
    expect(checker2.calls.length).toBeGreaterThan(0);
  });

  it("sends an item anyway when the check fails, and reports it", async () => {
    const { service, checker } = await setup();
    checker.failFor.add("fair");

    const result = await service.checkAndNotify();

    expect(result.sent).toContain("fair");
    expect(result.errors).toEqual([{ id: "fair", title: "Targi szkół średnich dla klas 8", error: "class check failed, sending it anyway: check failed" }]);
  });

  it("can be switched off per run", async () => {
    const { service, checker } = await setup();
    checker.otherClasses.add("fair");

    const result = await service.checkAndNotify({ classFilter: false });

    expect(result.sent).toContain("fair");
    expect(checker.calls).toEqual([]);
  });

  it("sends everything when no class is configured", async () => {
    const { service } = await makeService([notice("fair", "2026-11-30")]);
    expect((await service.checkAndNotify()).sent).toEqual(["fair"]);
  });

  it("preview shows what is kept and left out without translating, sending or opening", async () => {
    const { service, checker, translator, notifier, source } = await setup();
    checker.otherClasses.add("fair");

    const preview = await service.previewClassFilter();

    expect(preview.kept.map((k) => [k.id, k.audience])).toEqual([
      ["school", "whole school"],
      ["msg-1", "whole school"],
      ["msg-2", "whole school"],
    ]);
    expect(preview.skipped).toEqual([{ id: "fair", title: "Targi szkół średnich dla klas 8", audience: "grades 7-8" }]);
    expect(translator.calls).toEqual([]);
    expect((notifier as FakeNotifier).sent).toEqual([]);
    expect(source.opened).toEqual([]);
  });
});
