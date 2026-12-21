import { useEffect, useRef, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

import { applyUpdate, type ApplyUpdateEnv } from "./applyUpdate.ts";
import { reconcileBuild } from "./staleBuild.ts";
import { browserUpdateWatchEnv, createUpdateWatcher } from "./updateWatch.ts";

const OFFLINE_NOTE_MS = 5000;
// Give the service worker time to fetch the new version before judging the build stale.
const STALE_CHECK_DELAY_MS = 15_000;
/** Sent when an update needs the network and there is none. */
const NO_NETWORK = "copibus:update-offline";
const TRIED_KEY = "copibus.staleReloadTried";

async function latestBuildId(): Promise<string | null> {
  try {
    const res = await fetch(`/build.json?t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: unknown };
    return typeof body.id === "string" ? body.id : null;
  } catch {
    return null;
  }
}

const browserApplyEnv: ApplyUpdateEnv = {
  waiting: async () => (await navigator.serviceWorker?.getRegistration())?.waiting ?? null,
  onControllerChange(listener) {
    navigator.serviceWorker?.addEventListener("controllerchange", listener);
    return () => navigator.serviceWorker?.removeEventListener("controllerchange", listener);
  },
  reload: () => window.location.reload(),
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

// Something was typed, ticked or picked (a photo to scan) on the screen now open: a reload would lose it.
let touched = false;
if (typeof document !== "undefined") {
  for (const type of ["input", "change"]) document.addEventListener(type, () => (touched = true), true);
  window.addEventListener("hashchange", () => (touched = false));
}

/** Drops the service workers and their caches, then reloads: the page comes back from the network. Local data (localStorage) stays. */
async function hardReload(): Promise<void> {
  const registrations = await navigator.serviceWorker?.getRegistrations();
  await Promise.all((registrations ?? []).map((r) => r.unregister()));
  if (typeof caches !== "undefined") {
    const keys = await caches.keys();
    // The downloaded OCR engine, voices and map tiles are big and still good: only the app's own caches go.
    await Promise.all(keys.filter((k) => !/^(ocr|map-tiles|voice|voix|piper)/u.test(k)).map((k) => caches.delete(k)));
  }
  window.location.reload();
}

// One watch for the whole app: the registration callback can fire again.
const updates = createUpdateWatcher(browserUpdateWatchEnv);

/** Shows a banner when a new version is cached, so the driver chooses when to reload. */
export function UpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) updates.watch(registration);
    },
  });

  // An installed iPhone app can stay on an old build (its banner never shows): compare with the
  // deployed build and fix it by itself, outside driving.
  const needRefreshRef = useRef(needRefresh);
  useEffect(() => {
    needRefreshRef.current = needRefresh;
  }, [needRefresh]);
  useEffect(() => {
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible" || !navigator.onLine) return;
      timer = window.setTimeout(() => {
        void reconcileBuild({
          latestId: latestBuildId,
          isBusy: () => touched || document.querySelector(".drive, dialog[open], .vault-recovery") !== null,
          runningId: __BUILD_ID__,
          applyWaiting: () => {
            if (!needRefreshRef.current) return false;
            void applyUpdate(browserApplyEnv);
            return true;
          },
          hardReload,
          triedFor: () => window.sessionStorage.getItem(TRIED_KEY),
          markTried: (id) => window.sessionStorage.setItem(TRIED_KEY, id),
        });
      }, STALE_CHECK_DELAY_MS);
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // Good news, not a task: a small note that leaves by itself instead of a banner on top of the day.
  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), OFFLINE_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const onOffline = () => setOffline(true);
    window.addEventListener(NO_NETWORK, onOffline);
    return () => window.removeEventListener(NO_NETWORK, onOffline);
  }, []);

  if (needRefresh) {
    return (
      <div className="banner" role="status">
        <span>{offline ? "Pas de réseau : réessaie plus tard, ta version marche toujours." : "Nouvelle version prête."}</span>
        <button type="button" className="btn" onClick={() => (setOffline(false), void applyUpdate(browserApplyEnv))}>
          Mettre à jour
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setNeedRefresh(false)}>
          Plus tard
        </button>
      </div>
    );
  }
  if (offlineReady) {
    return (
      <div className="toast" role="status">
        <span>Prêt à marcher sans réseau.</span>
        <button type="button" className="toast-close" aria-label="Fermer" onClick={() => setOfflineReady(false)}>
          ×
        </button>
      </div>
    );
  }
  return null;
}
