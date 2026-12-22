import { afterEach, describe, expect, it, vi } from "vitest";
import { isUpdateReady, markUpdating, setUpdateReady, subscribeUpdateReady, takeUpdated } from "./updateNotice.ts";

function memory() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

afterEach(() => setUpdateReady(false));

describe("update notice", () => {
  it("tells its listeners only when the answer changes", () => {
    const listener = vi.fn();
    const stop = subscribeUpdateReady(listener);
    setUpdateReady(true);
    setUpdateReady(true);
    expect(isUpdateReady()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    setUpdateReady(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("takeUpdated", () => {
  it("confirms a new build once", () => {
    const store = memory();
    markUpdating(store, "old");
    expect(takeUpdated(store, "new")).toBe(true);
    expect(takeUpdated(store, "new")).toBe(false);
  });

  it("confirms nothing on a plain start or when the build did not change", () => {
    const store = memory();
    expect(takeUpdated(store, "new")).toBe(false);
    markUpdating(store, "old");
    expect(takeUpdated(store, "old")).toBe(false);
  });
});
