import { useEffect, useRef, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

import { hardReload, latestBuildId, NO_NETWORK, switchToNewVersion } from "./browserUpdate.ts";
import { reconcileBuild } from "./staleBuild.ts";
import { setUpdateReady, takeUpdated } from "./updateNotice.ts";
import { browserUpdateWatchEnv, createUpdateWatcher } from "./updateWatch.ts";

const NOTE_MS = 5000;
// Give the service worker time to fetch the new version before judging the build stale.
const STALE_CHECK_DELAY_MS = 15_000;
const TRIED_KEY = "copibus.staleReloadTried";

// Something was typed, ticked or picked (a photo to scan) on the screen now open: a reload would lose it.
let touched = false;
if (typeof document !== "undefined") {
  for (const type of ["input", "change"]) document.addEventListener(type, () => (touched = true), true);
  window.addEventListener("hashchange", () => (touched = false));
}

// One watch for the whole app: the registration callback can fire again.
const updates = createUpdateWatcher(browserUpdateWatchEnv);

// Read once per start, when the module loads.
const updatedAtStart = typeof window !== "undefined" && takeUpdated(window.sessionStorage, __BUILD_ID__);

/**
 * Shows a banner when a new version is cached, so the driver chooses when to reload.
 * `quiet`: the Moi screen is open and shows the update itself.
 */
export function UpdatePrompt({ quiet }: { quiet: boolean }) {
  const [updated, setUpdated] = useState(updatedAtStart);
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
            void switchToNewVersion();
            return true;
          },
          hardReload,
          triedFor: () => window.sessionStorage.getItem(TRIED_KEY),
          markTried: (id) => window.sessionStorage.setItem(TRIED_KEY, id),
        }).then((outcome) => {
          // Not switched by itself: the driver sees it waiting in Moi.
          if (outcome === "busy" || outcome === "gave-up") setUpdateReady(true);
          else if (outcome === "current") setUpdateReady(false);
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

  // « Plus tard » closes the banner; the badge on Moi stays.
  useEffect(() => {
    if (needRefresh) setUpdateReady(true);
  }, [needRefresh]);

  useEffect(() => {
    if (!updated) return;
    const timer = window.setTimeout(() => setUpdated(false), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [updated]);

  // Good news, not a task: a small note that leaves by itself instead of a banner on top of the day.
  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const onOffline = () => setOffline(true);
    window.addEventListener(NO_NETWORK, onOffline);
    return () => window.removeEventListener(NO_NETWORK, onOffline);
  }, []);

  if (needRefresh && !quiet) {
    return (
      <div className="banner" role="status">
        <span>{offline ? "Pas de réseau : réessaie plus tard, ta version marche toujours." : "Nouvelle version prête."}</span>
        <button type="button" className="btn" onClick={() => (setOffline(false), void switchToNewVersion())}>
          Mettre à jour
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => setNeedRefresh(false)}>
          Plus tard
        </button>
      </div>
    );
  }
  if (updated) {
    return (
      <div className="toast" role="status">
        <span>Mise à jour installée.</span>
        <button type="button" className="toast-close" aria-label="Fermer" onClick={() => setUpdated(false)}>
          ×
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
