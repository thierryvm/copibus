import type { SupabaseClient } from "@supabase/supabase-js";
import { AUTH_STORAGE_KEY } from "./authClient.ts";
import { fetchBackupRow, syncBackup } from "./backup.ts";
import { forgetBackupKey, loadBackupKey } from "./backupKeyStore.ts";
import { isBackedUp } from "./backupSnapshot.ts";
import { exclusive } from "./exclusive.ts";
import { isUncopied, readLocalVault } from "./vault.ts";
import { syncVaultNow } from "./vaultSync.ts";

type Store = Pick<Storage, "removeItem" | "key" | "length">;

const keysOf = (store: Store): string[] => Array.from({ length: store.length }, (_, i) => store.key(i) ?? "");

/** What a driver puts in himself, unlike a setting the app may write alone. */
const OWN = /^copibus\.(plan\.|planlog\.|hours\.|service\.|duties$)/;

/** True on a device where the driver has not put anything yet. */
export function isUnused(store: Store): boolean {
  return !keysOf(store).some((k) => OWN.test(k));
}

/** Everything Copibus keeps in this storage, the sign-in included. */
export function eraseStore(store: Store): void {
  for (const k of keysOf(store)) if (k.startsWith("copibus.")) store.removeItem(k);
}

/**
 * « Se déconnecter et tout effacer ici », for someone else's computer. Nothing is erased unless the
 * account has just confirmed that it holds the same codes and the same data: false otherwise.
 */
export function leaveDevice(sb: SupabaseClient, userId: string): Promise<boolean> {
  return exclusive(async () => {
    const store = window.localStorage;
    const vault = await syncVaultNow(sb, userId);
    if (vault.kind === "choose") return false;
    const key = await loadBackupKey(userId);
    if (key) {
      if ((await syncBackup(sb, userId, key)).kind !== "ok") return false;
      // The copy is worth nothing if the account no longer has the vault that opens it.
      const row = await fetchBackupRow(sb, userId);
      if (!row || vault.kind !== "ok" || (row.blob.vaultId !== undefined && row.blob.vaultId !== vault.blob.id)) return false;
    } else if (keysOf(store).some(isBackedUp)) return false;
    await sb.auth.signOut({ scope: "local" });
    // A code saved while the account was answering: keep everything.
    const now = readLocalVault();
    if (now && isUncopied(now)) return false;
    await forgetBackupKey();
    eraseStore(store);
    store.removeItem(AUTH_STORAGE_KEY);
    return true;
  });
}
