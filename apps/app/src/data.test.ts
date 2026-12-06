import { describe, expect, it } from "vitest";
import { clock, currentStepIndex, weekDays } from "./data.ts";

describe("weekDays", () => {
  it("lists Monday to Sunday of the week holding a Tuesday", () => {
    expect(weekDays("20261208")).toEqual([
      "20261207",
      "20261208",
      "20261209",
      "20261210",
      "20261211",
      "20261212",
      "20261213",
    ]);
  });

  it("puts a Sunday at the end of its week, not the start of the next", () => {
    expect(weekDays("20261213")[0]).toBe("20261207");
    expect(weekDays("20261213")[6]).toBe("20261213");
  });

  it("crosses a month and a year boundary", () => {
    expect(weekDays("20270101")).toEqual([
      "20261228",
      "20261229",
      "20261230",
      "20261231",
      "20270101",
      "20270102",
      "20270103",
    ]);
  });

  it("keeps seven distinct dates over the autumn clock change", () => {
    const days = weekDays("20261025");
    expect(days[0]).toBe("20261019");
    expect(new Set(days).size).toBe(7);
    expect(days[6]).toBe("20261025");
  });
});

describe("clock", () => {
  it("shows times past midnight as a wall-clock time", () => {
    expect(clock("24:35")).toBe("00:35");
    expect(clock("05:44")).toBe("05:44");
  });
});

describe("currentStepIndex", () => {
  const starts = [6 * 3600, 7 * 3600, null, 9 * 3600];
  it("opens the first step before the day starts", () => {
    expect(currentStepIndex(starts, 5 * 3600, 12 * 3600)).toBe(0);
  });
  it("finds the step under way", () => {
    expect(currentStepIndex(starts, 7.5 * 3600, 12 * 3600)).toBe(1);
    expect(currentStepIndex(starts, 10 * 3600, 12 * 3600)).toBe(3);
  });
  it("goes back to the first step once the day is over", () => {
    expect(currentStepIndex(starts, 13 * 3600, 12 * 3600)).toBe(0);
  });
  it("handles a sheet without times", () => {
    expect(currentStepIndex([null, null], 8 * 3600, null)).toBe(0);
  });
});
