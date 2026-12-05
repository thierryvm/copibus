import { describe, expect, it } from "vitest";
import { formatClock, parseServiceTime } from "./time.ts";

describe("parseServiceTime", () => {
  it("reads GTFS times with seconds", () => {
    expect(parseServiceTime("06:51:00")).toBe(6 * 3600 + 51 * 60);
  });
  it("reads HH:MM times from service sheets", () => {
    expect(parseServiceTime("17:57")).toBe(17 * 3600 + 57 * 60);
  });
  it("keeps times past midnight on the same service day", () => {
    expect(parseServiceTime("25:10:00")).toBe(25 * 3600 + 10 * 60);
  });
  it.each(["", "6h51", "06:61", "06:51:75", "abc", "100:00:00"])("rejects %j", (value) => {
    expect(() => parseServiceTime(value)).toThrow(RangeError);
  });
});

describe("formatClock", () => {
  it("formats a morning time", () => {
    expect(formatClock(parseServiceTime("06:05"))).toBe("06:05");
  });
  it("wraps times past midnight to a wall clock", () => {
    expect(formatClock(parseServiceTime("25:10:00"))).toBe("01:10");
  });
  it("rejects negative input", () => {
    expect(() => formatClock(-1)).toThrow(RangeError);
  });
});
