import { useRegisterSW } from "virtual:pwa-register/react";

import { browserUpdateWatchEnv, createUpdateWatcher } from "./updateWatch.ts";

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
