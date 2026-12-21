/** What applying an update needs from the browser, so tests can stand in for it. */
export interface ApplyUpdateEnv {
  /** The service worker waiting to take over, if any. */
  readonly waiting: () => Promise<{ postMessage(message: unknown): void } | null>;
  /** Calls the listener once when a new service worker takes control. Returns its removal. */
  readonly onControllerChange: (listener: () => void) => () => void;
  readonly reload: () => void;
  /** Last resort when nothing happened: drop the service workers and the app's caches, then reload. */
  readonly hardReload: () => Promise<void>;
  /** Starts a one-shot timer and returns its cancellation. */
  readonly after: (ms: number, listener: () => void) => () => void;
}

/** How long to wait for the new worker before resetting, in milliseconds. */
export const APPLY_TIMEOUT_MS = 3000;

/**
 * "Mettre à jour" on an iPhone home-screen app: the library's own reload waits for an event
 * that iOS does not always send, so the button did nothing. This asks the waiting worker to
 * take over, reloads as soon as it does, and if nothing happens within a few seconds resets
 * the service worker instead of leaving the driver with a dead button.
 */
export async function applyUpdate(env: ApplyUpdateEnv): Promise<void> {
  let done = false;
  const finish = (action: () => void | Promise<void>) => {
    if (done) return;
    done = true;
    stopListening();
    cancelTimer();
    void action();
  };
  const stopListening = env.onControllerChange(() => finish(env.reload));
  const cancelTimer = env.after(APPLY_TIMEOUT_MS, () => finish(env.hardReload));
  const waiting = await env.waiting();
  if (waiting) waiting.postMessage({ type: "SKIP_WAITING" });
}
