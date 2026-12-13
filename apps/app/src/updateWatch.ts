const HOURLY_MS = 60 * 60 * 1000;

/** What the update watch needs from the browser, so tests can stand in for it. */
export interface UpdateWatchEnv {
  readonly isVisible: () => boolean;
  readonly isOnline: () => boolean;
  /** Adds a visibility listener and returns its removal. */
  readonly onVisibilityChange: (listener: () => void) => () => void;
  /** Starts a repeating timer and returns its cancellation. */
  readonly every: (ms: number, listener: () => void) => () => void;
}

export const browserUpdateWatchEnv: UpdateWatchEnv = {
  isVisible: () => document.visibilityState === "visible",
  isOnline: () => navigator.onLine,
  onVisibilityChange(listener) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  every(ms, listener) {
    const timer = window.setInterval(listener, ms);
    return () => window.clearInterval(timer);
  },
};

/**
 * A home-screen app on iOS is resumed, not reloaded, so the browser never
 * looks for a new service worker on its own. The watch looks when the app
 * comes back to the foreground, and every hour while it stays open.
 *
 * The registration callback can fire more than once (hot reload, a new
 * registration), so each new watch first stops the previous one: listeners
 * and timers never pile up. A repeated callback for the registration already
 * watched changes nothing, and once a registration has been replaced, a late
 * callback for it is ignored: an older registration never takes over again.
 */
/** The one thing the watch needs from a service worker registration. */
export interface Updatable {
  update(): Promise<unknown>;
}

export function createUpdateWatcher(env: UpdateWatchEnv) {
  let stop: (() => void) | null = null;
  let current: Updatable | null = null;
  // Registrations that were watched and then replaced; never watched again.
  const retired = new WeakSet<Updatable>();
  return {
    watch(registration: Updatable): void {
      if (registration === current && stop !== null) return;
      if (retired.has(registration)) return;
      if (current !== null && current !== registration) retired.add(current);
      stop?.();
      current = registration;
      const check = () => {
        if (!env.isVisible() || !env.isOnline()) return;
        // A failed check (network drop) is retried at the next resume or hour.
        registration.update().catch(() => undefined);
      };
      const offVisibility = env.onVisibilityChange(check);
      const offTimer = env.every(HOURLY_MS, check);
      stop = () => {
        offVisibility();
        offTimer();
        stop = null;
      };
    },
    stop(): void {
      stop?.();
    },
  };
}
