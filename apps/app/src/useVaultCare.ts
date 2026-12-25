import { useSyncExternalStore } from "react";
import { accountsEnabled, hasStoredSession } from "./authClient.ts";
import { VAULT_COPIED_EVENT, VAULT_EVENT, isUncopied, readLocalVault } from "./vault.ts";
import type { VaultBlob } from "./vaultCrypto.ts";
import { isEmptyVault } from "./vaultHistory.ts";

/** Signed in, the copy leaves on its own: worth a word only once it has had time to. */
const SIGNED_IN_GRACE_MS = 60 * 60_000;
/** The first background round after opening the app must have a chance to answer. */
const START_GRACE_MS = 45_000;
const LOOK_EVERY_MS = 60_000;

/** True when losing this phone, or the app's icon, would lose the driver's codes. */
export function onlyOnThisPhone(blob: VaultBlob | null, signedIn: boolean, now: number, sinceStart: number): boolean {
  if (!blob || isEmptyVault(blob) || !isUncopied(blob)) return false;
  if (!signedIn) return true;
  return sinceStart > START_GRACE_MS && now - Date.parse(blob.updatedAt) > SIGNED_IN_GRACE_MS;
}

function subscribe(listener: () => void): () => void {
  const timer = window.setInterval(listener, LOOK_EVERY_MS);
  window.addEventListener(VAULT_EVENT, listener);
  window.addEventListener(VAULT_COPIED_EVENT, listener);
  document.addEventListener("visibilitychange", listener);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener(VAULT_EVENT, listener);
    window.removeEventListener(VAULT_COPIED_EVENT, listener);
    document.removeEventListener("visibilitychange", listener);
  };
}

const look = () => onlyOnThisPhone(readLocalVault(), accountsEnabled && hasStoredSession(), Date.now(), performance.now());

/** Set while the codes exist nowhere but on this phone. */
export function useVaultCare(): boolean {
  return useSyncExternalStore(subscribe, look);
}
