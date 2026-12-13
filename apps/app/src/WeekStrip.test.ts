import { describe, expect, it } from "vitest";
import { weekOf } from "./WeekStrip.tsx";

describe("week strip", () => {
  it("lays out Monday to Sunday around any day", () => {
    expect(weekOf("20261214")).toEqual(["20261214", "20261215", "20261216", "20261217", "20261218", "20261219", "20261220"]);
    expect(weekOf("20261213")[0]).toBe("20261207");
    expect(weekOf("20261231").at(-1)).toBe("20270103");
  });
});
