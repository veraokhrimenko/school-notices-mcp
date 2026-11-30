import { describe, expect, it } from "vitest";
import { localDate } from "../src/service.js";
import { FakeNotifier, makeService, notice } from "./helpers.js";

/** 30 November 2026, 17:00 local time: the daily run. */
const at17 = (day: number) => new Date(2026, 10, day, 17, 0).getTime();

const notices = [
  notice("old", "2026-11-24"),
  notice("week", "2026-11-28"),
  notice("yesterday", "2026-11-29"),
  notice("today", "2026-11-30"),
];

describe("localDate", () => {
  it("counts days back in local time, across month boundaries", () => {
    expect(localDate(at17(30))).toBe("2026-11-30");
    expect(localDate(at17(30), 1)).toBe("2026-11-29");
    expect(localDate(new Date(2026, 11, 1, 9, 0).getTime(), 1)).toBe("2026-11-30");
  });
});

describe("check_and_notify date window", () => {
  it("sends only today's and yesterday's notices by default (max_age_days = 1)", async () => {
    const { service } = await makeService(notices, { maxAgeDays: 1, now: () => at17(30) });

    const result = await service.checkAndNotify();

    expect(result).toMatchObject({ sent: ["yesterday", "today"], new_count: 2, skipped_old: 2 });
  });

  it("lets a run override the window: 0 = today only, null = no limit", async () => {
    const todayOnly = await makeService(notices, { maxAgeDays: 1, now: () => at17(30) });
    const everything = await makeService(notices, { maxAgeDays: 1, now: () => at17(30) });

    expect((await todayOnly.service.checkAndNotify({ maxAgeDays: 0 })).sent).toEqual(["today"]);
    expect((await everything.service.checkAndNotify({ maxAgeDays: null })).sent).toEqual(["old", "week", "yesterday", "today"]);
  });

  it("daily at 17:00: yesterday's notices published after the last run are still sent, nothing twice", async () => {
    let now = at17(29);
    const { service, source, notifier } = await makeService([notice("a", "2026-11-29")], { maxAgeDays: 1, now: () => now });

    const day1 = await service.checkAndNotify();
    // Published on the 29th after the 17:00 run, then the 30th's own notice.
    source.notices = [notice("a", "2026-11-29"), notice("b", "2026-11-29"), notice("c", "2026-11-30")];
    now = at17(30);
    const day2 = await service.checkAndNotify();

    expect(day1.sent).toEqual(["a"]);
    expect(day2.sent).toEqual(["b", "c"]);
    expect((notifier as FakeNotifier).sent).toHaveLength(3);
  });

  it("accepts dates with a time and never drops a notice whose date it cannot read", async () => {
    const { service } = await makeService(
      [notice("timed", "2026-11-29 18:05"), notice("odd-format", "29.11.2026"), notice("old", "2026-11-01")],
      { maxAgeDays: 1, now: () => at17(30) },
    );

    const result = await service.checkAndNotify();

    expect(result.sent.sort()).toEqual(["odd-format", "timed"]);
    expect(result.skipped_old).toBe(1);
  });
});
