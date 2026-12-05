import { describe, expect, it } from "vitest";
import { isoWeekday, isoWeekdayOfYmd, parseDayMask, parseObs, runsOn } from "./serviceMask.ts";

describe("parseDayMask", () => {
  it("reads Monday, Tuesday, Thursday, Friday", () => {
    expect(parseDayMask("12*45**")).toEqual([1, 2, 4, 5]);
  });
  it("reads Wednesday only", () => {
    expect(parseDayMask("**3****")).toEqual([3]);
  });
  it.each(["1234567X", "21*45**", "12*45*", ""])("rejects %j", (mask) => {
    expect(() => parseDayMask(mask)).toThrow(RangeError);
  });
});

describe("parseObs", () => {
  it("splits sign code and mask", () => {
    expect(parseObs("401|12*45**")).toEqual({ signCode: "401", days: [1, 2, 4, 5] });
  });
  it("rejects a field without a mask", () => {
    expect(() => parseObs("401")).toThrow(RangeError);
  });
  it("trims spaces around both parts", () => {
    expect(parseObs(" 401 | 12*45** ")).toEqual({ signCode: "401", days: [1, 2, 4, 5] });
  });
  it.each([" |12*45**", "401| ", "|", "401|12*45**|x"])("rejects %j", (obs) => {
    expect(() => parseObs(obs)).toThrow(RangeError);
  });
});

describe("runsOn", () => {
  // 7 December 2026 is a Monday, 9 December 2026 a Wednesday.
  const monday = new Date(2026, 11, 7);
  const wednesday = new Date(2026, 11, 9);
  const sunday = new Date(2026, 11, 13);

  it("computes ISO weekdays", () => {
    expect(isoWeekday(monday)).toBe(1);
    expect(isoWeekday(sunday)).toBe(7);
  });
  it("keeps the Wednesday version apart from the weekday version", () => {
    expect(runsOn(parseDayMask("12*45**"), wednesday)).toBe(false);
    expect(runsOn(parseDayMask("**3****"), wednesday)).toBe(true);
    expect(runsOn(parseDayMask("12*45**"), monday)).toBe(true);
  });
});

describe("isoWeekdayOfYmd", () => {
  it("reads calendar dates without a time zone", () => {
    expect(isoWeekdayOfYmd("20261207")).toBe(1);
    expect(isoWeekdayOfYmd("20261209")).toBe(3);
    expect(isoWeekdayOfYmd("20261213")).toBe(7);
  });
  it.each(["2026127", "20261332", "20260230", "abcdefgh"])("rejects %j", (ymd) => {
    expect(() => isoWeekdayOfYmd(ymd)).toThrow(RangeError);
  });
});
