import { readLocalVault, writeLocalVault } from "./vault.ts";
import { parseVaultBlob, type VaultBlob } from "./vaultCrypto.ts";
import { reconcile, setAside } from "./vaultHistory.ts";

/** Well above the largest vault: anything bigger is not one of ours, and is not even read. */
export const MAX_FILE_BYTES = 500_000;

/** The vault as a file: the same sealed blob as on the phone, nothing in clear. */
export function vaultFileText(blob: VaultBlob, now = new Date()): string {
  return JSON.stringify(
    {
      note: "Coffre Copibus, chiffré. Ne modifie pas ce fichier. Pour le retrouver : Copibus, Moi, Mon coffre, « Reprendre un fichier », puis ta phrase du coffre.",
      saved_at: now.toISOString(),
      vault: blob,
    },
    null,
    1,
  );
}

/** A plain-text name: every phone's share sheet takes it, and the driver finds it by its date. */
export function vaultFileName(now = new Date()): string {
  return `copibus-coffre-${now.toISOString().slice(0, 10)}.txt`;
}

/** The vault of a Copibus file, or null: a vault copy, or « Télécharger mes données ». */
export function readVaultFile(text: string): VaultBlob | null {
  try {
    const x = JSON.parse(text) as { vault?: unknown; vault_encrypted?: { blob?: unknown } | null } | null;
    return parseVaultBlob(x?.vault) ?? parseVaultBlob(x?.vault_encrypted?.blob);
  } catch {
    return null;
  }
}

/** `restored`: it is the vault in use. `joined`: same vault, brought together. `aside`: another one, kept beside. */
export type BroughtBack = "restored" | "joined" | "aside";

/** Brings the vault of a file onto this phone; what the phone holds is never written over. */
export function bringBack(file: VaultBlob): BroughtBack {
  const local = readLocalVault();
  const next = !local ? file : local.id === file.id ? reconcile(local, file) : setAside(local, file);
  if (!writeLocalVault(next)) throw new Error("storage");
  return !local ? "restored" : local.id === file.id ? "joined" : "aside";
}
