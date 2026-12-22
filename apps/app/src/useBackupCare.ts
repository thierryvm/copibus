import { useSyncExternalStore } from "react";

import { accountsEnabled } from "./authClient.ts";
import { backupNeedsCare } from "./backup.ts";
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

function needsCare(): boolean {
  if (!accountsEnabled) return false;
  try {
    return backupNeedsCare(readMeta(window.localStorage));
  } catch {
    return false;
  }
}

/** True while the account backup waits for the driver (see backupNeedsCare). */
export function useBackupCare(): boolean {
  return useSyncExternalStore(subscribe, needsCare);
}
