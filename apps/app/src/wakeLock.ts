// Keeps the screen on while the driver follows a course. The browser drops the
// lock whenever the page is hidden (screen locked, app switched), so the
// controller asks for it again each time the page comes back to the foreground.

export type WakeLockState = "unsupported" | "off" | "pending" | "on" | "lost" | "error";

interface Sentinel {
  readonly released: boolean;
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

export interface WakeLockEnv {
  /** `navigator.wakeLock`, or undefined when the browser lacks the API. */
  wakeLock: { request(type: "screen"): Promise<Sentinel> } | undefined;
  isVisible(): boolean;
  onVisibilityChange(listener: () => void): () => void;
}

export interface WakeLockController {
  state(): WakeLockState;
  enable(): Promise<void>;
  disable(): Promise<void>;
  subscribe(listener: () => void): () => void;
  /**
   * Starts taking the lock back each time the page returns to the foreground.
   * The returned function stops that and releases the lock; `watch` may be
   * called again afterwards (React StrictMode mounts effects twice).
   */
  watch(): () => void;
}

export function createWakeLockController(env: WakeLockEnv): WakeLockController {
  let current: WakeLockState = env.wakeLock ? "off" : "unsupported";
  let wanted = false;
  let sentinel: Sentinel | null = null;
  // Bumped on every enable/disable so a late answer to an old request is ignored.
  let generation = 0;
  const listeners = new Set<() => void>();

  function set(next: WakeLockState): void {
    if (next === current) return;
    current = next;
    for (const l of listeners) l();
  }

  async function acquire(): Promise<void> {
    const api = env.wakeLock;
    if (!api || !wanted || sentinel !== null) return;
    if (!env.isVisible()) {
      // Requests fail on hidden pages; try again when the page shows up.
      set("lost");
      return;
    }
    const mine = ++generation;
    set("pending");
    try {
      const s = await api.request("screen");
      if (mine !== generation || !wanted) {
        await s.release();
        return;
      }
      sentinel = s;
      s.addEventListener("release", () => {
        if (sentinel !== s) return;
        sentinel = null;
        // Released by the system (page hidden, low battery): not by the driver.
        if (wanted) set("lost");
      });
      set("on");
    } catch {
      if (mine === generation && wanted) set("error");
    }
  }

  return {
    state: () => current,
    async enable() {
      if (!env.wakeLock) return;
      wanted = true;
      await acquire();
    },
    async disable() {
      wanted = false;
      generation++;
      const s = sentinel;
      sentinel = null;
      if (env.wakeLock) set("off");
      if (s && !s.released) await s.release();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    watch() {
      const stopWatching = env.onVisibilityChange(() => {
        if (env.isVisible()) void acquire();
      });
      return () => {
        stopWatching();
        wanted = false;
        generation++;
        const s = sentinel;
        sentinel = null;
        if (env.wakeLock) set("off");
        if (s && !s.released) void s.release();
      };
    },
  };
}

export function browserWakeLockEnv(): WakeLockEnv {
  return {
    wakeLock: "wakeLock" in navigator ? navigator.wakeLock : undefined,
    isVisible: () => document.visibilityState === "visible",
    onVisibilityChange(listener) {
      document.addEventListener("visibilitychange", listener);
      return () => document.removeEventListener("visibilitychange", listener);
    },
  };
}
