import { describe, expect, it } from "vitest";

describe("test time zone", () => {
  it("runs in Brussels time (winter UTC+1, summer UTC+2)", () => {
    expect(new Date(Date.UTC(2026, 11, 12, 12)).getHours()).toBe(13);
    expect(new Date(Date.UTC(2026, 6, 12, 12)).getHours()).toBe(14);
  });
});
