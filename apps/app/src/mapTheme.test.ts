import { afterEach, describe, expect, it } from "vitest";

import { mapIsDark, readMapTheme, sunElevation } from "./mapTheme.ts";

const store = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
});

afterEach(() => store.clear());

describe("sunElevation", () => {
  it("is high at winter noon and below the horizon at night in Banneux", () => {
    // 20 December: solar noon ≈ 12:38 local (11:38 UTC), elevation ≈ 16°.
    expect(sunElevation(Date.UTC(2026, 11, 20, 11, 38))).toBeGreaterThan(14);
    expect(sunElevation(Date.UTC(2026, 11, 20, 11, 38))).toBeLessThan(18);
    expect(sunElevation(Date.UTC(2026, 11, 20, 4, 30))).toBeLessThan(-20);
  });
  it("crosses the horizon around the published sunrise and sunset (≈ 08:40 and 16:35 local in December)", () => {
    expect(mapIsDark("auto", Date.UTC(2026, 11, 20, 7, 20))).toBe(true); // 08:20 local
    expect(mapIsDark("auto", Date.UTC(2026, 11, 20, 8, 0))).toBe(false); // 09:00
    expect(mapIsDark("auto", Date.UTC(2026, 11, 20, 15, 15))).toBe(false); // 16:15
    expect(mapIsDark("auto", Date.UTC(2026, 11, 20, 15, 55))).toBe(true); // 16:55
  });
  it("follows the long summer days", () => {
    expect(mapIsDark("auto", Date.UTC(2026, 5, 21, 19, 0))).toBe(false); // 21:00 local
    expect(mapIsDark("auto", Date.UTC(2026, 5, 21, 21, 0))).toBe(true); // 23:00
  });
});

describe("map theme choice", () => {
  it("forces dark or light whatever the hour", () => {
    expect(mapIsDark("dark", Date.UTC(2026, 5, 21, 11, 0))).toBe(true);
    expect(mapIsDark("light", Date.UTC(2026, 11, 20, 2, 0))).toBe(false);
  });
  it("defaults to Auto, keeps an old night-map choice, and reads a saved choice", () => {
    expect(readMapTheme()).toBe("auto");
    store.set("copibus.drive.night", "0");
    expect(readMapTheme()).toBe("auto");
    store.set("copibus.drive.night", "1");
    expect(readMapTheme()).toBe("dark");
    store.set("copibus.drive.mapTheme", "light");
    expect(readMapTheme()).toBe("light");
    store.set("copibus.drive.mapTheme", "bogus");
    expect(readMapTheme()).toBe("dark");
  });
});
