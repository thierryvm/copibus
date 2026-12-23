import { describe, expect, it } from "vitest";
import { createWakeLockController, type WakeLockEnv } from "./wakeLock.ts";

class FakeSentinel {
  released = false;
  private onRelease: (() => void) | null = null;
  addEventListener(_type: "release", listener: () => void): void {
    this.onRelease = listener;
  }
  async release(): Promise<void> {
    if (this.released) return;
    this.released = true;
    this.onRelease?.();
  }
}

function fakeEnv(options: { supported?: boolean; fail?: boolean; needsTouch?: boolean } = {}) {
  let visible = true;
  let onVisibility: (() => void) | null = null;
  let touched = false;
  let onTouch: (() => void) | null = null;
  let onTick: (() => void) | null = null;
  const sentinels: FakeSentinel[] = [];
  const env: WakeLockEnv = {
    wakeLock:
      options.supported === false
        ? undefined
        : {
            async request() {
              if (options.fail || (options.needsTouch && !touched)) throw new Error("NotAllowedError");
              const s = new FakeSentinel();
              sentinels.push(s);
              return s;
            },
          },
    isVisible: () => visible,
    onVisibilityChange(listener) {
      onVisibility = listener;
      return () => {
        onVisibility = null;
      };
    },
    onGesture(listener) {
      onTouch = listener;
      return () => {
        onTouch = null;
      };
    },
    every(_ms, listener) {
      onTick = listener;
      return () => {
        onTick = null;
      };
    },
  };
  return {
    env,
    sentinels,
    async touch() {
      touched = true;
      onTouch?.();
      await Promise.resolve();
      await Promise.resolve();
    },
    async tick() {
      onTick?.();
      await Promise.resolve();
      await Promise.resolve();
    },
    // Like the browser: hiding the page releases the lock.
    async hide() {
      visible = false;
      for (const s of sentinels) await s.release();
      onVisibility?.();
    },
    async show() {
      visible = true;
      onVisibility?.();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

describe("wake lock controller", () => {
  it("reports unsupported browsers and does nothing", async () => {
    const { env } = fakeEnv({ supported: false });
    const c = createWakeLockController(env);
    await c.enable();
    expect(c.state()).toBe("unsupported");
  });

  it("holds the lock once enabled", async () => {
    const { env, sentinels } = fakeEnv();
    const c = createWakeLockController(env);
    expect(c.state()).toBe("off");
    await c.enable();
    expect(c.state()).toBe("on");
    expect(sentinels).toHaveLength(1);
  });

  it("takes the lock back when the page returns to the foreground", async () => {
    const fake = fakeEnv();
    const c = createWakeLockController(fake.env);
    c.watch();
    await c.enable();
    await fake.hide();
    expect(c.state()).toBe("lost");
    await fake.show();
    expect(c.state()).toBe("on");
    expect(fake.sentinels).toHaveLength(2);
  });

  it("does not take the lock back after the driver turned it off", async () => {
    const fake = fakeEnv();
    const c = createWakeLockController(fake.env);
    c.watch();
    await c.enable();
    await c.disable();
    expect(c.state()).toBe("off");
    expect(fake.sentinels[0]?.released).toBe(true);
    await fake.hide();
    await fake.show();
    expect(c.state()).toBe("off");
    expect(fake.sentinels).toHaveLength(1);
  });

  it("still takes the lock back after a stop and a new watch (StrictMode remount)", async () => {
    const fake = fakeEnv();
    const c = createWakeLockController(fake.env);
    const stop = c.watch();
    stop();
    c.watch();
    await c.enable();
    await fake.hide();
    await fake.show();
    expect(c.state()).toBe("on");
    expect(fake.sentinels).toHaveLength(2);
  });

  it("releases the lock when watching stops", async () => {
    const fake = fakeEnv();
    const c = createWakeLockController(fake.env);
    const stop = c.watch();
    await c.enable();
    stop();
    expect(c.state()).toBe("off");
    expect(fake.sentinels[0]?.released).toBe(true);
  });

  it("reports a refused request", async () => {
    const { env } = fakeEnv({ fail: true });
    const c = createWakeLockController(env);
    await c.enable();
    expect(c.state()).toBe("error");
  });

  it("gets the lock on the first touch when the page resumed without one (Safari, 23/12)", async () => {
    const fake = fakeEnv({ needsTouch: true });
    const c = createWakeLockController(fake.env);
    c.watch();
    await c.enable();
    expect(c.state()).toBe("error");
    const seen: string[] = [];
    c.subscribe(() => seen.push(c.state()));
    await fake.tick();
    expect(seen).toEqual([]);
    await fake.touch();
    expect(c.state()).toBe("on");
    await fake.touch();
    expect(fake.sentinels).toHaveLength(1);
  });

  it("takes back a lock the phone dropped while the page stayed visible", async () => {
    const fake = fakeEnv();
    const c = createWakeLockController(fake.env);
    c.watch();
    await c.enable();
    await fake.sentinels[0]?.release();
    expect(c.state()).toBe("lost");
    await fake.tick();
    expect(c.state()).toBe("on");
  });

  it("never asks on a touch the driver made with the lock off", async () => {
    const fake = fakeEnv();
    const c = createWakeLockController(fake.env);
    c.watch();
    await fake.touch();
    await fake.tick();
    expect(fake.sentinels).toHaveLength(0);
  });

  it("notifies subscribers of each change", async () => {
    const { env } = fakeEnv();
    const c = createWakeLockController(env);
    const seen: string[] = [];
    c.subscribe(() => seen.push(c.state()));
    await c.enable();
    await c.disable();
    expect(seen).toEqual(["pending", "on", "off"]);
  });
});
