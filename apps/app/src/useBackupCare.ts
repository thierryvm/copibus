import { useSyncExternalStore } from "react";

import { accountsEnabled, hasStoredSession } from "./authClient.ts";
import { backupCutOff, backupNeedsCare } from "./backup.ts";
import { readMeta } from "./backupSnapshot.ts";

/** The background backup writes its state silently: look again at this pace, and when the app comes back. */
const LOOK_EVERY_MS = 60_000;

function subscribe(listener: () => void): () => void {
  const timer = window.setInterval(listener, LOOK_EVERY_MS);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", listener);
  };
}

/** What the driver has to do: sign in again, or open the account screen to mend the backup. */
export type BackupCare = "sign-in" | "mend";

function needsCare(): BackupCare | null {
  if (!accountsEnabled) return null;
  try {
    const meta = readMeta(window.localStorage);
    if (backupCutOff(meta, hasStoredSession())) return "sign-in";
    return backupNeedsCare(meta) ? "mend" : null;
  } catch {
    return null;
  }
}

/** Set while the account backup waits for the driver (see backupCutOff and backupNeedsCare). */
export function useBackupCare(): BackupCare | null {
  return useSyncExternalStore(subscribe, needsCare);
}
