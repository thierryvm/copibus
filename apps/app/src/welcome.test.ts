import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestStart, takeStart } from "./startRequest.ts";

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal("window", { localStorage, dispatchEvent: () => true, addEventListener: () => undefined });
  vi.stubGlobal("localStorage", localStorage);
});
afterEach(() => vi.unstubAllGlobals());

describe("the welcome of a new driver", () => {
  it("shows on a phone where nothing was entered, until it is finished", async () => {
    const { needsWelcome, welcomeDone } = await import("./welcomeState.ts");
    expect(needsWelcome()).toBe(true);
    welcomeDone();
    expect(needsWelcome()).toBe(false);
  });
  it("never shows to a driver who already has a planning, a service or closed the old card", async () => {
    const { needsWelcome } = await import("./welcomeState.ts");
    for (const key of ["copibus.plan.20261221", "copibus.service.20261221", "copibus.duties", "copibus.newDevice.dismissed"]) {
      store.clear();
      store.set(key, "1");
      expect([key, needsWelcome()]).toEqual([key, false]);
    }
  });
});

describe("the start asked by the welcome", () => {
  it("is taken once", () => {
    requestStart("sim", 1000);
    expect(takeStart(2000)).toBe("sim");
    expect(takeStart(2000)).toBeNull();
  });
  it("is dropped when the day opens much later", () => {
    requestStart("road", 1000);
    expect(takeStart(60_000)).toBeNull();
  });
});
