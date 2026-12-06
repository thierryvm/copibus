import { useRegisterSW } from "virtual:pwa-register/react";

const HOURLY_MS = 60 * 60 * 1000;

/**
 * A home-screen app on iOS is resumed, not reloaded, so the browser never
 * looks for a new service worker on its own. Look when the app comes back to
 * the foreground, and every hour while it stays open.
 */
function watchForUpdates(registration: ServiceWorkerRegistration): void {
  const check = () => {
    if (document.visibilityState !== "visible" || !navigator.onLine) return;
    // A failed check (network drop) is retried at the next resume or hour.
    registration.update().catch(() => undefined);
  };
  document.addEventListener("visibilitychange", check);
  window.setInterval(check, HOURLY_MS);
}

/** Shows a banner when a new version is cached, so the driver chooses when to reload. */
export function UpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) watchForUpdates(registration);
    },
  });

  if (needRefresh) {
    return (
      <div className="banner" role="status">
        <span>Nouvelle version prête.</span>
        <button type="button" className="btn" onClick={() => void updateServiceWorker(true)}>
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
      <div className="banner" role="status">
        <span>Copibus fonctionne maintenant hors ligne.</span>
        <button type="button" className="btn btn-ghost" onClick={() => setOfflineReady(false)}>
          OK
        </button>
      </div>
    );
  }
  return null;
}
