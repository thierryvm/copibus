import { useEffect, useState } from "react";

import { browserManualUpdateEnv, NO_NETWORK } from "./browserUpdate.ts";
import { runManualUpdate, type ManualUpdateOutcome } from "./manualUpdate.ts";
import { setUpdateReady, useUpdateReady } from "./updateNotice.ts";

type Status = "idle" | "checking" | "downloading" | ManualUpdateOutcome;

const MESSAGES: Record<Status, string> = {
  idle: "",
  checking: "Je regarde s'il y a une nouvelle version…",
  downloading: "J'installe la nouvelle version, l'app va se relancer toute seule…",
  applying: "L'app se relance…",
  current: "Tu es à jour : c'est la dernière version.",
  offline: "Impossible de vérifier : pas de réseau, ou trop faible. Ta version marche toujours, réessaie plus tard.",
  slow: "Le réseau est lent : le téléchargement continue. Réessaie dans une minute.",
};

/** The running version, and one button that fetches and installs the latest one. */
export function UpdateCard() {
  const [status, setStatus] = useState<Status>("idle");
  const ready = useUpdateReady();
  const busy = status === "checking" || status === "downloading" || status === "applying";

  useEffect(() => {
    const onOffline = () => setStatus("offline");
    window.addEventListener(NO_NETWORK, onOffline);
    return () => window.removeEventListener(NO_NETWORK, onOffline);
  }, []);

  const update = async () => {
    setStatus("checking");
    const outcome = await runManualUpdate(browserManualUpdateEnv, () => {
      setUpdateReady(true);
      setStatus("downloading");
    });
    if (outcome === "current") setUpdateReady(false);
    // Applying can end offline: that message arrives by event and must stay.
    if (outcome !== "applying") setStatus(outcome);
  };

  return (
    <div className={`card me-card${ready ? " is-ready" : ""}`}>
      <p>
        <strong>{ready ? "Une mise à jour est prête" : "Mise à jour"}</strong>
      </p>
      <p className="muted small">Ta version : {__BUILD_LABEL__}</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void update()}>
        {busy ? "Un instant…" : ready ? "Mettre à jour" : "Chercher une mise à jour"}
      </button>
      <p role="status" className="small">
        {MESSAGES[status]}
      </p>
    </div>
  );
}
