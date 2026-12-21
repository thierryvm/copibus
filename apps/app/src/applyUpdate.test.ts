import { describe, expect, it, vi } from "vitest";
import { applyUpdate, type ApplyUpdateEnv } from "./applyUpdate.ts";

function fake(waiting: boolean) {
  let changed: (() => void) | null = null;
  let timer: (() => void) | null = null;
  const posted: unknown[] = [];
  const env: ApplyUpdateEnv = {
    waiting: async () => (waiting ? { postMessage: (m) => void posted.push(m) } : null),
    onControllerChange: (l) => {
      changed = l;
      return () => {
        changed = null;
      };
    },
    reload: vi.fn(),
    hardReload: vi.fn(async () => undefined),
    after: (_ms, l) => {
      timer = l;
      return () => {
        timer = null;
      };
    },
  };
  return { env, posted, fireChange: () => changed?.(), fireTimer: () => timer?.() };
}

describe("applyUpdate", () => {
  it("asks the waiting worker to take over and reloads when it does", async () => {
    const f = fake(true);
    await applyUpdate(f.env);
    expect(f.posted).toEqual([{ type: "SKIP_WAITING" }]);
    f.fireChange();
    expect(f.env.reload).toHaveBeenCalledTimes(1);
    expect(f.fireTimer()).toBeUndefined();
    expect(f.env.hardReload).not.toHaveBeenCalled();
  });
  it("resets the service worker when nothing happens in time", async () => {
    const f = fake(true);
    await applyUpdate(f.env);
    f.fireTimer();
    expect(f.env.hardReload).toHaveBeenCalledTimes(1);
    expect(f.env.reload).not.toHaveBeenCalled();
  });
  it("resets too when no worker is waiting", async () => {
    const f = fake(false);
    await applyUpdate(f.env);
    expect(f.posted).toEqual([]);
    f.fireTimer();
    expect(f.env.hardReload).toHaveBeenCalledTimes(1);
  });
});
