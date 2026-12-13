import { describe, expect, it } from "vitest";
import { dayNames, formatDayMask, sheetDayMask, versionDayMask, isoWeekday, isoWeekdayOfYmd, parseDayMask, parseObs, readableDays, runsOn } from "./serviceMask.ts";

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

describe("formatDayMask", () => {
  it("prints the mask as on the service sheet", () => {
    expect(formatDayMask([1, 2, 4, 5])).toBe("12*45**");
    expect(formatDayMask([3])).toBe("**3****");
    expect(formatDayMask([7])).toBe("******7");
    expect(formatDayMask([])).toBe("*******");
  });

  it("round-trips with parseDayMask whatever the input order", () => {
    expect(formatDayMask([5, 1, 4, 2])).toBe("12*45**");
    for (const mask of ["1234567", "12*45**", "*****67"]) {
      expect(formatDayMask(parseDayMask(mask))).toBe(mask);
    }
  });
});

describe("dayNames", () => {
  it("lists French short day names in weekday order", () => {
    expect(dayNames([1, 2, 4, 5])).toBe("lu ma je ve");
    expect(dayNames([7])).toBe("di");
    expect(dayNames([6, 3])).toBe("me sa");
    expect(dayNames([])).toBe("");
  });
});

describe("readableDays", () => {
  it("writes a single day in full", () => {
    expect(readableDays([7])).toBe("dimanche");
    expect(readableDays([3])).toBe("mercredi");
  });
  it("collapses a run of three days or more", () => {
    expect(readableDays([1, 2, 3, 4, 5])).toBe("lu à ve");
    expect(readableDays([5, 6, 7])).toBe("ve à di");
  });
  it("keeps short names for broken sets and pairs", () => {
    expect(readableDays([1, 2, 4, 5])).toBe("lu ma je ve");
    expect(readableDays([6, 7])).toBe("sa di");
  });
  it("names the full week and the empty set", () => {
    expect(readableDays([1, 2, 3, 4, 5, 6, 7])).toBe("tous les jours");
    expect(readableDays([])).toBe("aucun jour");
  });
  it("ignores order and duplicates", () => {
    expect(readableDays([5, 1, 3, 2, 4, 4])).toBe("lu à ve");
  });
});

describe("sheetDayMask", () => {
  it("prints the masks as the depot's sheets do", () => {
    expect(sheetDayMask([1, 2, 4, 5])).toBe("12*45");
    expect(sheetDayMask([3])).toBe("**3**");
    expect(sheetDayMask([7])).toBe("******7");
    expect(sheetDayMask([6])).toBe("*****6");
    expect(sheetDayMask([1, 2, 3, 4, 5, 6, 7])).toBe("1234567");
    expect(sheetDayMask([])).toBe("*****");
  });
});

describe("versionDayMask", () => {
  it("prints a holiday version as the sheet's eighth place, never as every weekday", () => {
    expect(versionDayMask({ days: [1, 2, 3, 4, 5, 6, 7], dayCode: "FE" })).toBe("*******8");
  });

  it("prints other versions as the sheet mask of their weekdays", () => {
    expect(versionDayMask({ days: [1, 2, 4, 5], dayCode: "N3" })).toBe("12*45");
  });
});
