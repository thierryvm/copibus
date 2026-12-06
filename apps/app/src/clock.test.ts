import { describe, expect, it } from "vitest";
import { secondsSinceMidnight, wallClock } from "./clock.ts";

describe("secondsSinceMidnight", () => {
  it("reads the YYYYMMDD service day the app stores", () => {
    const now = new Date(2026, 11, 7, 5, 44, 30).getTime();
    expect(secondsSinceMidnight("20261207", now)).toBe(5 * 3600 + 44 * 60 + 30);
  });

  it("goes past 24:00 for a service that ends after midnight", () => {
    const now = new Date(2026, 11, 8, 0, 30, 0).getTime();
    expect(secondsSinceMidnight("20261207", now)).toBe(24 * 3600 + 30 * 60);
  });

  it("matches the timetable on the days the clocks change", () => {
    // 29 March and 25 October 2026: 23- and 25-hour days in Belgium.
    expect(secondsSinceMidnight("20260329", new Date(2026, 2, 29, 5, 0, 0).getTime())).toBe(5 * 3600);
    expect(secondsSinceMidnight("20261025", new Date(2026, 9, 25, 5, 0, 0).getTime())).toBe(5 * 3600);
    expect(secondsSinceMidnight("20261024", new Date(2026, 9, 25, 0, 30, 0).getTime())).toBe(24 * 3600 + 30 * 60);
  });
});

describe("wallClock", () => {
  it("shows today's time while looking at tomorrow's service", () => {
    expect(wallClock(-28405)).toBe(24 * 3600 - 28405);
  });

  it("wraps a time past midnight and drops fractions", () => {
    expect(wallClock(24 * 3600 + 90.7)).toBe(90);
  });
});
