import { useSyncExternalStore } from "react";

import { accountsEnabled, hasStoredSession } from "./authClient.ts";
import { backupCutOff, backupNeedsCare } from "./backup.ts";
import { BACKUP_CARE_EVENT } from "./backupEvents.ts";
import { readMeta } from "./backupSnapshot.ts";

/** The background backup writes its state silently: look again at this pace, and when the app comes back. */
const LOOK_EVERY_MS = 60_000;

function subscribe(listener: () => void): () => void {
  const timer = window.setInterval(listener, LOOK_EVERY_MS);
  document.addEventListener("visibilitychange", listener);
  window.addEventListener(BACKUP_CARE_EVENT, listener);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", listener);
    window.removeEventListener(BACKUP_CARE_EVENT, listener);
  };
}

/** What the driver has to do: sign in again, bring his data to this new device, or mend the backup. */
export type BackupCare = "sign-in" | "restore" | "mend";

function needsCare(): BackupCare | null {
  if (!accountsEnabled) return null;
  try {
    const meta = readMeta(window.localStorage);
    const signedIn = hasStoredSession();
    if (backupCutOff(meta, signedIn)) return "sign-in";
    if (meta.waiting && signedIn) return "restore";
    return backupNeedsCare(meta) ? "mend" : null;
  } catch {
    return null;
  }
}

/** Set while the account backup waits for the driver (see backupCutOff and backupNeedsCare). */
export function useBackupCare(): BackupCare | null {
  return useSyncExternalStore(subscribe, needsCare);
}
