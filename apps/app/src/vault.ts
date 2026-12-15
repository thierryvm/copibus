import type { SupabaseClient } from "@supabase/supabase-js";
import { parseVaultBlob, type VaultBlob } from "./vaultCrypto.ts";

/** The encrypted vault as kept on this phone. Nothing in clear, ever. */
export const VAULT_KEY = "copibus.vault.v1";
/** Failed unlocks in a row and when the last one happened: slows down a guesser holding the phone. */
const FAIL_KEY = "copibus.vault.fails";

/** The open vault closes after this long without a touch, and at once when the app leaves the screen. */
export const IDLE_LOCK_MS = 3 * 60_000;
/** A shown code hides itself again after this long. */
export const REVEAL_MS = 15_000;
/** A copied code is wiped from the clipboard after this long (when the browser lets us). */
export const CLIPBOARD_MS = 30_000;

export function readLocalVault(): VaultBlob | null {
  try {
    const raw = localStorage.getItem(VAULT_KEY);
    return raw ? parseVaultBlob(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function writeLocalVault(blob: VaultBlob | null): boolean {
  try {
    if (blob) localStorage.setItem(VAULT_KEY, JSON.stringify(blob));
    else localStorage.removeItem(VAULT_KEY);
    return true;
  } catch {
    return false;
  }
}

interface Fails {
  n: number;
  at: number;
}

function readFails(): Fails {
  try {
    const f = JSON.parse(localStorage.getItem(FAIL_KEY) ?? "null") as Fails | null;
    return f && typeof f.n === "number" && typeof f.at === "number" ? f : { n: 0, at: 0 };
  } catch {
    return { n: 0, at: 0 };
  }
}

/** Five free tries, then 30 s, 1 min, 2 min… up to 15 min between tries. */
export function lockoutDelayMs(n: number): number {
  if (n < 5) return 0;
  return Math.min(15 * 60_000, 30_000 * 2 ** (n - 5));
}

/** Milliseconds left before the next try is allowed (0: go ahead). */
export function waitBeforeTry(now = Date.now()): number {
  const f = readFails();
  return Math.max(0, f.at + lockoutDelayMs(f.n) - now);
}

export function recordFailure(now = Date.now()): void {
  const f = readFails();
  try {
    localStorage.setItem(FAIL_KEY, JSON.stringify({ n: f.n + 1, at: now }));
  } catch {
    // Not remembered: the passphrase derivation still makes each guess slow.
  }
}

export function clearFailures(): void {
  try {
    localStorage.removeItem(FAIL_KEY);
  } catch {
    // Nothing to do.
  }
}

/** The copy kept in the driver's account, if any. Never decrypted on the server. */
export async function fetchAccountVault(sb: SupabaseClient, userId: string): Promise<VaultBlob | null> {
  const { data, error } = await sb.from("vaults").select("blob").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  return data ? parseVaultBlob(data.blob) : null;
}

export async function pushAccountVault(sb: SupabaseClient, userId: string, blob: VaultBlob): Promise<void> {
  const { error } = await sb.from("vaults").upsert({ user_id: userId, blob });
  if (error) throw error;
}

export async function deleteAccountVault(sb: SupabaseClient, userId: string): Promise<void> {
  const { error } = await sb.from("vaults").delete().eq("user_id", userId);
  if (error) throw error;
}

export type SyncPlan =
  | { kind: "same" }
  | { kind: "push" }
  | { kind: "pull" }
  /** Two different vaults: the driver chooses, Copibus never merges secrets on its own. */
  | { kind: "choose"; local: VaultBlob; remote: VaultBlob };

/** What to do with the phone's copy and the account's copy. */
export function planSync(local: VaultBlob | null, remote: VaultBlob | null): SyncPlan {
  if (!local && !remote) return { kind: "same" };
  if (!remote) return { kind: "push" };
  if (!local) return { kind: "pull" };
  if (local.id !== remote.id) return { kind: "choose", local, remote };
  if (local.updatedAt === remote.updatedAt && local.data.ct === remote.data.ct) return { kind: "same" };
  return local.updatedAt > remote.updatedAt ? { kind: "push" } : { kind: "pull" };
}
