import type { SupabaseClient } from "@supabase/supabase-js";
import { exclusive } from "./exclusive.ts";
import { markCopied, readLocalVault, writeLocalVault } from "./vault.ts";
import { parseVaultBlob, type VaultBlob } from "./vaultCrypto.ts";
import { holdsAside, joinAside } from "./vaultAside.ts";
import { reconcile, sameCopy, setAside } from "./vaultHistory.ts";

/** The copy kept in the driver's account (table `vaults`), and which writing of it was read. */
interface VaultRow {
  blob: VaultBlob;
  rev: string;
}

async function fetchVaultRow(sb: SupabaseClient, userId: string): Promise<VaultRow | null> {
  const { data, error } = await sb.from("vaults").select("blob, updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const blob = parseVaultBlob(data.blob);
  // Never taken for "no vault": the next push would overwrite it.
  if (!blob) throw new Error("account vault unreadable");
  return { blob, rev: String(data.updated_at) };
}

/** The copy kept in the driver's account, if any. Never decrypted on the server. */
export async function fetchAccountVault(sb: SupabaseClient, userId: string): Promise<VaultBlob | null> {
  return (await fetchVaultRow(sb, userId))?.blob ?? null;
}

/** Writes the row only if nobody changed it since it was read; false when somebody did. */
async function pushVaultRow(sb: SupabaseClient, userId: string, blob: VaultBlob, rev: string | null): Promise<boolean> {
  if (rev === null) {
    const { error } = await sb.from("vaults").insert({ user_id: userId, blob }).select("updated_at").single();
    if (error?.code === "23505") return false;
    if (error) throw error;
    return true;
  }
  const { data, error } = await sb.from("vaults").update({ blob }).eq("user_id", userId).eq("updated_at", rev).select("updated_at");
  if (error) throw error;
  return data.length > 0;
}

export async function deleteAccountVault(sb: SupabaseClient, userId: string): Promise<void> {
  const { error } = await sb.from("vaults").delete().eq("user_id", userId);
  if (error) throw error;
}

export type VaultSync =
  /** No vault anywhere. */
  | { kind: "none" }
  /** Phone and account hold this same copy: said only once the account has answered. */
  | { kind: "ok"; blob: VaultBlob }
  /** Two different vaults: the driver chooses, Copibus never merges two vaults on its own. */
  | { kind: "choose"; local: VaultBlob; remote: VaultBlob };

function done(blob: VaultBlob): VaultSync {
  markCopied(blob);
  return { kind: "ok", blob };
}

/**
 * One round, called from inside `exclusive`. The phone's copy is read again after each answer of the
 * account, and nothing is awaited until it is written: a code saved meanwhile is never lost.
 */
export async function syncVaultNow(sb: SupabaseClient, userId: string, keep?: "local" | "remote"): Promise<VaultSync> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await fetchVaultRow(sb, userId);
    const local = readLocalVault();
    if (!local && !row) return { kind: "none" };
    let blob: VaultBlob;
    if (!local || !row) blob = (local ?? row?.blob) as VaultBlob;
    else if (local.id === row.blob.id) blob = reconcile(local, row.blob);
    // Already settled on one side: the vault in use there keeps the other one aside.
    else if (holdsAside(row.blob, local)) blob = joinAside(row.blob, local);
    else if (holdsAside(local, row.blob)) blob = joinAside(local, row.blob);
    else if (!keep) return { kind: "choose", local, remote: row.blob };
    else blob = keep === "local" ? setAside(local, row.blob) : setAside(row.blob, local);
    if ((!local || !sameCopy(local, blob)) && !writeLocalVault(blob)) throw new Error("storage");
    if (row && sameCopy(row.blob, blob)) return done(blob);
    if (await pushVaultRow(sb, userId, blob, row?.rev ?? null)) {
      // Saved again while this one was on its way: send that one too.
      const after = readLocalVault();
      if (!after || sameCopy(after, blob)) return done(blob);
    }
  }
  throw new Error("vault busy");
}

/** Brings the phone's copy and the account's copy together; `keep` settles two different vaults. */
export function syncVault(sb: SupabaseClient, userId: string, keep?: "local" | "remote"): Promise<VaultSync> {
  return exclusive(() => syncVaultNow(sb, userId, keep));
}
