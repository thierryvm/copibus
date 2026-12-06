import { describe, expect, it } from "vitest";
import { nextMouthOpening } from "./Mascot.tsx";

describe("nextMouthOpening", () => {
  it("returns the closed position when the mouth closes", () => {
    expect(nextMouthOpening(false, () => 0.9)).toBe(0.25);
  });

  it("opens between half and fully open", () => {
    expect(nextMouthOpening(true, () => 0)).toBe(0.5);
    expect(nextMouthOpening(true, () => 0.999)).toBeCloseTo(0.9995);
  });
});

describe("assistant name", () => {
  it("defaults to EVE", async () => {
    const { NAME } = await import("./Mascot.tsx");
    expect(NAME).toBe("EVE");
  });
});
