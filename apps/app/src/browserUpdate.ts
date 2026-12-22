import { applyUpdate, type ApplyUpdateEnv } from "./applyUpdate.ts";
import type { ManualUpdateEnv } from "./manualUpdate.ts";
import { markUpdating } from "./updateNotice.ts";

/** Sent when an update needs the network and there is none. */
export const NO_NETWORK = "copibus:update-offline";
const BUILD_CHECK_TIMEOUT_MS = 10_000;

/** The id of the deployed build, or null when it cannot be read (no network, or too slow). */
export async function latestBuildId(): Promise<string | null> {
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), BUILD_CHECK_TIMEOUT_MS);
  try {
    const res = await fetch(`/build.json?t=${Date.now()}`, { cache: "no-store", signal: abort.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: unknown };
    return typeof body.id === "string" ? body.id : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/** Drops the service workers and their caches, then reloads: the page comes back from the network. Local data (localStorage) stays. */
export async function hardReload(): Promise<void> {
  const registrations = await navigator.serviceWorker?.getRegistrations();
  await Promise.all((registrations ?? []).map((r) => r.unregister()));
  if (typeof caches !== "undefined") {
    const keys = await caches.keys();
    // The downloaded OCR engine, voices and map tiles are big and still good: only the app's own caches go.
    await Promise.all(keys.filter((k) => !/^(ocr|map-tiles|voice|voix|piper)/u.test(k)).map((k) => caches.delete(k)));
  }
  markUpdating(window.sessionStorage, __BUILD_ID__);
  window.location.reload();
}

const browserApplyEnv: ApplyUpdateEnv = {
  waiting: async () => (await navigator.serviceWorker?.getRegistration())?.waiting ?? null,
  onControllerChange(listener) {
    navigator.serviceWorker?.addEventListener("controllerchange", listener);
    return () => navigator.serviceWorker?.removeEventListener("controllerchange", listener);
  },
  reload: () => {
    markUpdating(window.sessionStorage, __BUILD_ID__);
    window.location.reload();
  },
  hardReload: async () => {
    // Without a network the reset would leave a blank page: keep the version on hand.
    if ((await latestBuildId()) === null) window.dispatchEvent(new Event(NO_NETWORK));
    else await hardReload();
  },
  after(ms, listener) {
    const timer = window.setTimeout(listener, ms);
    return () => window.clearTimeout(timer);
  },
};

/** Switches to the version already downloaded; the page reloads. */
export const switchToNewVersion = () => applyUpdate(browserApplyEnv);

/** Asks the browser for the new service worker and waits until it is fully downloaded (or failed). */
async function downloadNewWorker(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration();
  if (!registration) return;
  // A failed check is not the end: applying falls back to a reset from the network.
  await registration.update().catch(() => undefined);
  const worker = registration.installing;
  if (!worker) return;
  await new Promise<void>((resolve) => {
    const check = () => {
      if (worker.state === "installing") return;
      worker.removeEventListener("statechange", check);
      resolve();
    };
    worker.addEventListener("statechange", check);
    check();
  });
}

export const browserManualUpdateEnv: ManualUpdateEnv = {
  runningId: __BUILD_ID__,
  latestId: latestBuildId,
  download: downloadNewWorker,
  apply: switchToNewVersion,
  after: browserApplyEnv.after,
};
