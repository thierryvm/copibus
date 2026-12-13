import { describe, expect, it } from "vitest";
import { belgianHolidays, durationMinutes, formatDuration, isSundayOrHoliday, spanMinutes, totalHours, weekStart, weeksOfMonth, type DayHours } from "./hours.ts";

describe("hours", () => {
  it("reads and writes lengths of time", () => {
    expect(durationMinutes("07:58")).toBe(478);
    expect(durationMinutes("7:58")).toBe(478);
    expect(durationMinutes("07h58")).toBeNull();
    expect(durationMinutes("25:00")).toBeNull();
    expect(formatDuration(478)).toBe("7 h 58");
    expect(formatDuration(1966)).toBe("32 h 46");
    expect(formatDuration(-15)).toBe("−0 h 15");
  });
  it("measures the planning span, over midnight too", () => {
    expect(spanMinutes("05:48", "17:57")).toBe(729);
    expect(spanMinutes("22:00", "01:30")).toBe(210);
    expect(spanMinutes(null, "17:57")).toBeNull();
  });
  it("knows the Belgian public holidays", () => {
    const h2026 = belgianHolidays(2026);
    // Easter 2026 = 5 April.
    expect([...h2026].sort()).toEqual(["20260101", "20260406", "20260501", "20260514", "20260525", "20260721", "20260815", "20261101", "20261111", "20261225"]);
    expect(belgianHolidays(2027).has("20270329")).toBe(true); // Easter Monday 2027
    expect(isSundayOrHoliday("20261213")).toBe(true);
    expect(isSundayOrHoliday("20261225")).toBe(true);
    expect(isSundayOrHoliday("20261214")).toBe(false);
  });
  it("finds the Monday of a week", () => {
    expect(weekStart("20261213")).toBe("20261207");
    expect(weekStart("20261207")).toBe("20261207");
    expect(weekStart("20270101")).toBe("20261228");
  });
  it("adds up an invented week", () => {
    const d = (ymd: string, work: number | null, duty: number | null, span: number | null): DayHours => ({ ymd, service: "x", work, duty, span, source: work === null ? null : "planning" });
    const week = [d("20270111", 330, 331, 331), d("20270112", 433, 473, 729), d("20270113", null, null, 739), d("20270114", 330, 331, 331), d("20270115", 330, 331, 331), d("20270117", 543, 582, 716)];
    const t = totalHours(week);
    expect(formatDuration(t.work)).toBe("32 h 46");
    expect(t.missing).toBe(1);
    expect(t.premium).toBe(1 + 40 + 1 + 1 + 39);
    expect(t.sundayWork).toBe(543);
    expect(weeksOfMonth(week, "202701").map((w) => [w.monday, w.days.length])).toEqual([["20270111", 6]]);
  });
  it("keeps a day with only TTE in the TD total", () => {
    const t = totalHours([{ ymd: "20261216", service: "205", work: 290, duty: null, span: 421, source: "sheet" }]);
    expect(t.duty).toBe(290);
    expect(t.premium).toBe(0);
  });
});
