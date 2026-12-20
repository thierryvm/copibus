import { useEffect } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

import { browserUpdateWatchEnv, createUpdateWatcher } from "./updateWatch.ts";

const OFFLINE_NOTE_MS = 5000;

// One watch for the whole app: the registration callback can fire again.
const updates = createUpdateWatcher(browserUpdateWatchEnv);

/** Shows a banner when a new version is cached, so the driver chooses when to reload. */
export function UpdatePrompt() {
  const {
    offlineReady: [offlineReady, setOfflineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      if (registration) updates.watch(registration);
    },
  });

  // Good news, not a task: a small note that leaves by itself instead of a banner on top of the day.
  useEffect(() => {
    if (!offlineReady) return;
    const timer = window.setTimeout(() => setOfflineReady(false), OFFLINE_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [offlineReady, setOfflineReady]);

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
