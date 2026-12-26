import { useState } from "react";
import { accountsEnabled, hasStoredSession } from "./authClient.ts";
import { BACKUP_CARE } from "./backupCareText.ts";
import { isUnused } from "./deviceData.ts";
import { useBackupCare } from "./useBackupCare.ts";
import { readStorage, useDayChoices, writeStorage } from "./data.ts";

/** The driver said this device needs no account: the hint does not come back. */
const DISMISSED_KEY = "copibus.newDevice.dismissed";

/**
 * On top of the day screens of a new device (test of 2026-12-26: on his PC the driver found an empty
 * app and nothing told him where his data was): sign in, then « Retrouver ».
 */
export function NewDevice() {
  const care = useBackupCare();
  // A first planning or service saved here ends the hint.
  useDayChoices();
  const [dismissed, setDismissed] = useState(() => readStorage(DISMISSED_KEY) !== null);

  if (care === "restore")
    return (
      <a className="card me-link new-device" href="#/account">
        <span className="toggle-label">{BACKUP_CARE.restore.title}</span>
        <span className="toggle-help">{BACKUP_CARE.restore.help}</span>
      </a>
    );
  if (!accountsEnabled || dismissed || hasStoredSession() || !isUnused(window.localStorage)) return null;
  return (
    <div className="card me-card new-device">
      <p>
        <strong>Tu utilises déjà Copibus ailleurs ?</strong>
      </p>
      <p className="small muted">Connecte-toi pour retrouver ici ton planning, tes services et tes réglages.</p>
      <div className="duty-actions">
        <a href="#/account" className="btn">
          Me connecter
        </a>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            writeStorage(DISMISSED_KEY, "1");
            setDismissed(true);
          }}
        >
          Non merci
        </button>
      </div>
    </div>
  );
}
