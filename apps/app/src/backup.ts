import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect } from "react";
import { getClient, hasStoredSession } from "./authClient.ts";
import { BACKUP_VERSION, newBackupKey, openBackupKey, openSnapshot, parseBackupBlob, sealSnapshot, type BackupBlob } from "./backupCrypto.ts";
import { upgradeSnapshot } from "./backupDuties.ts";
import { loadBackupKey, saveBackupKey } from "./backupKeyStore.ts";
import { applyRemote, covers, gatherSnapshot, hasUnsent, mergeSnapshots, ok, readMeta, writeMeta, type BackupMeta, type Snapshot, type VaultMatch } from "./backupSnapshot.ts";
import { announcePulled, announceCare, isDriving } from "./backupEvents.ts";
import { exclusive } from "./exclusive.ts";
import { fetchAccountVault, syncVaultNow } from "./vaultSync.ts";
import type { Sealed, VaultBlob } from "./vaultCrypto.ts";

/** The account copy: one opaque row per driver (table `backups`). The server cannot open it. */
export interface BackupRow {
  blob: BackupBlob;
  updatedAt: string;
}

export async function fetchBackupRow(sb: SupabaseClient, userId: string): Promise<BackupRow | null> {
  const { data, error } = await sb.from("backups").select("blob, updated_at").eq("user_id", userId).maybeSingle();
  if (error) throw error;
  const blob = data ? parseBackupBlob(data.blob) : null;
  return data && blob ? { blob, updatedAt: String(data.updated_at) } : null;
}

export async function deleteBackupRow(sb: SupabaseClient, userId: string): Promise<void> {
  const { error } = await sb.from("backups").delete().eq("user_id", userId);
  if (error) throw error;
}

/** Writes the row only if nobody else changed it since `rev` (null: only if there is none). */
async function pushRow(sb: SupabaseClient, userId: string, blob: BackupBlob, rev: string | null): Promise<string | "conflict"> {
  if (rev === null) {
    const { data, error } = await sb.from("backups").insert({ user_id: userId, blob }).select("updated_at").single();
    if (error) return error.code === "23505" ? "conflict" : Promise.reject(error);
    return String(data.updated_at);
  }
  const { data, error } = await sb.from("backups").update({ blob }).eq("user_id", userId).eq("updated_at", rev).select("updated_at");
  if (error) throw error;
  return data && data.length > 0 ? String(data[0]?.updated_at) : "conflict";
}

export type SyncResult =
  | { kind: "ok"; pulled: number; pushed: boolean }
  /** The key on this phone does not open the account copy (it was started over elsewhere). */
  | { kind: "wrong-key" };

export interface SyncOptions {
  /** A key just wrapped by the vault: seals the copy from now on (new backup, or a vault that changed). */
  rekey?: { key: CryptoKey; wrapped: Sealed; vaultId: string };
  /** The vault known to open this copy: recorded on the row when it is not yet. */
  vaultId?: string;
  /** « Retrouver »: what is missing on this phone comes back, it was not erased. */
  restoring?: boolean;
}

/**
 * One round: read the account copy, take what is newer there, send what is newer here.
 * Retries when another phone wrote in between (the merge is key by key, so nothing is lost).
 */
export async function syncBackup(sb: SupabaseClient, userId: string, key: CryptoKey, options: SyncOptions = {}): Promise<SyncResult> {
  const { rekey } = options;
  const store = window.localStorage;
  let pulled = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await fetchBackupRow(sb, userId);
    let remote: Snapshot | null = null;
    if (row) {
      try {
        remote = upgradeSnapshot(await openSnapshot(key, row.blob.data));
      } catch {
        return { kind: "wrong-key" };
      }
    }
    // From reading the phone to writing on it, nothing is awaited: a scan saved meanwhile is never lost.
    const known = readMeta(store);
    let meta: BackupMeta = known.user && known.user !== userId ? { rev: null, keys: {}, user: userId } : { ...known, user: userId };
    const gathered = gatherSnapshot(store, meta, Date.now(), options.restoring);
    meta = gathered.meta;
    let merged = gathered.snap;
    const vaultId = rekey?.vaultId ?? options.vaultId ?? row?.blob.vaultId;
    if (row && remote) {
      const m = mergeSnapshots(gathered.snap, remote);
      merged = m.merged;
      meta = applyRemote(store, meta, m.merged, m.take);
      pulled += m.take.length;
      if (!rekey && vaultId === row.blob.vaultId && covers(remote, merged)) {
        writeMeta(store, ok(meta, row.updatedAt));
        return { kind: "ok", pulled, pushed: false };
      }
    }
    writeMeta(store, meta);
    const wrapped = rekey?.wrapped ?? row?.blob.wrapped ?? fail();
    const blob: BackupBlob = { v: BACKUP_VERSION, ...(vaultId ? { vaultId } : {}), wrapped, data: await sealSnapshot(rekey?.key ?? key, merged) };
    const rev = await pushRow(sb, userId, blob, row?.updatedAt ?? null);
    if (rev !== "conflict") {
      writeMeta(store, ok(meta, rev));
      return { kind: "ok", pulled, pushed: true };
    }
  }
  throw new Error("backup busy");
}

function fail(): never {
  throw new Error("no wrapped backup key");
}

/** What « Sauvegarder maintenant » answers, once the account has replied: sent, or nothing new to send. */
export function manualBackupMessage(res: Extract<SyncResult, { kind: "ok" }>, at: Date): string {
  const time = at.toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit" });
  return res.pushed ? `Sauvegardé à ${time}. La copie est sur ton compte.` : `Déjà à jour, vérifié à ${time}. Rien de nouveau à envoyer.`;
}

/** Can the vault kept in the account open this backup? Decided on ids: nothing is decrypted. */
export function matchVault(row: BackupRow, account: Pick<VaultBlob, "id"> | null): VaultMatch {
  if (!account) return "gone";
  if (!row.blob.vaultId) return "unknown";
  return row.blob.vaultId === account.id ? "ok" : "old";
}

export type AlignResult = "none" | "same" | "rekeyed" | "unreadable" | "not-ready";

/**
 * Called with an open vault: makes sure this vault opens the account backup. A vault erased and
 * created again (or chosen over the account's) left the backup sealed by the old one: it looked fine
 * until a reinstall, then nobody could read it. The phone still holds the backup key, so the copy is
 * sealed again under a new key that the current vault wraps.
 */
export function alignBackup(sb: SupabaseClient, userId: string, vault: Pick<VaultBlob, "id">, vaultKey: CryptoKey): Promise<AlignResult> {
  return exclusive(async () => {
    const row = await fetchBackupRow(sb, userId);
    if (!row) return "none";
    // Never bind the backup to a vault that a reinstalled phone could not get back.
    if ((await fetchAccountVault(sb, userId))?.id !== vault.id) return "not-ready";
    let opened: CryptoKey | null = null;
    try {
      opened = await openBackupKey(vaultKey, row.blob.wrapped);
    } catch {
      // Wrapped by another vault.
    }
    if (opened) {
      if (row.blob.vaultId !== vault.id) await pushRow(sb, userId, { ...row.blob, vaultId: vault.id }, row.updatedAt);
      setVaultMatch("ok");
      return "same";
    }
    const old = await loadBackupKey(userId);
    if (!old) return "unreadable";
    const next = await newBackupKey(vaultKey);
    const res = await syncBackup(sb, userId, old, { rekey: { ...next, vaultId: vault.id } });
    if (res.kind === "wrong-key") return "unreadable";
    // Only once the account holds it: if this fails, the vault's passphrase still gets the key back.
    await saveBackupKey(userId, next.key);
    setVaultMatch("ok");
    return "rekeyed";
  });
}

let vaultChecked = false;
let running: Promise<void> | null = null;

/** Background round: the vault, then the backup for a phone that already holds its key; silent on failure (Moi and the card show it). */
export function backgroundSync(): Promise<void> {
  running ??= exclusive(async () => {
    try {
      if (!hasStoredSession() || navigator.onLine === false) return;
      const sb = await getClient();
      const { data } = await sb.auth.getSession();
      const userId = data.session?.user.id;
      if (!userId) return;
      // The vault first, whether or not the backup is on: a code just typed must not wait for the vault's screen.
      // On failure the next round tries again, and the vault's screen says where its copy stands.
      await syncVaultNow(sb, userId).catch(() => undefined);
      const key = await loadBackupKey(userId);
      if (!key) return setWaiting((await fetchBackupRow(sb, userId)) !== null);
      const res = await syncBackup(sb, userId, key);
      if (res.kind === "wrong-key") return setError("wrong-key");
      announcePulled(res.pulled);
      if (vaultChecked) return;
      const row = await fetchBackupRow(sb, userId);
      if (row) setVaultMatch(matchVault(row, await fetchAccountVault(sb, userId)));
      vaultChecked = true;
    } catch (e) {
      setError(e instanceof Error ? e.message.slice(0, 80) : "error");
    }
  }).finally(() => {
    running = null;
  });
  return running;
}

/** Sends what the driver has just changed; a round already on its way may have left without it. */
export async function sendChanges(): Promise<void> {
  if (!hasUnsent(window.localStorage)) return;
  await running;
  if (hasUnsent(window.localStorage)) await backgroundSync();
}

/** Asks the account only for the date of its copy (a few bytes), and takes the copy when another device wrote it. */
export async function lookForNews(): Promise<void> {
  const meta = readMeta(window.localStorage);
  if (meta.lastOkAt === undefined || running || !hasStoredSession() || navigator.onLine === false) return;
  try {
    const sb = await getClient();
    const { data: s } = await sb.auth.getSession();
    const userId = s.session?.user.id;
    if (!userId || userId !== meta.user) return;
    const { data } = await sb.from("backups").select("updated_at").eq("user_id", userId).maybeSingle();
    if (data && String(data.updated_at) !== readMeta(window.localStorage).rev) await backgroundSync();
  } catch {
    // No answer: the two-minute round tries again.
  }
}

function setError(lastError: string): void {
  const meta: BackupMeta = readMeta(window.localStorage);
  writeMeta(window.localStorage, { ...meta, lastError });
}

/** Records whether the account holds a backup this device still has to open (« Retrouver »). */
export function setWaiting(waiting: boolean): void {
  const meta = readMeta(window.localStorage);
  if (Boolean(meta.waiting) === waiting) return;
  const next: BackupMeta = { ...meta, waiting };
  if (!waiting) delete next.waiting;
  writeMeta(window.localStorage, next);
  announceCare();
}

export function setVaultMatch(vault: VaultMatch): void {
  writeMeta(window.localStorage, { ...readMeta(window.localStorage), vault });
}

/** No successful copy for this long: worth a word, a day without network is not. */
const STALE_MS = 3 * 86_400_000;

/** True when the backup needs the driver: shown in Moi, where a failure used to stay hidden. */
export function backupNeedsCare(meta: BackupMeta, now = Date.now()): boolean {
  if (meta.lastOkAt === undefined) return false;
  return meta.vault === "unknown" || meta.vault === "old" || meta.vault === "gone" || meta.lastError === "wrong-key" || meta.lastError === "backup too large" || now - meta.lastOkAt > STALE_MS;
}

/**
 * True when a phone that was backing up lost its sign-in without the driver asking: a password changed
 * (or « Déconnecter tous mes appareils ») on another device ends the session here. Nothing is copied until
 * the next sign-in, and nothing said so (2026-12-22).
 */
export function backupCutOff(meta: BackupMeta, signedIn: boolean): boolean {
  return meta.lastOkAt !== undefined && !signedIn && !meta.signedOut;
}

/** Called after a sign-out asked on this phone. */
export function noteSignedOut(): void {
  if (hasStoredSession()) return;
  writeMeta(window.localStorage, { ...readMeta(window.localStorage), signedOut: true });
}

/** Coming back to the app asks the account again, but not at every flick between two windows. */
const RETURN_GAP_MS = 10_000;
/** After a tap, time for the value to be written and for a second tap to join the same copy. */
const SEND_AFTER_MS = 1500;
/** App open on two devices side by side: how long a change may take to show on the other one. */
const NEWS_EVERY_MS = 15_000;

/**
 * Keeps the devices together while the app is open: at start, every 2 minutes, when it leaves the
 * screen and when it comes back. Outside a drive, a change also leaves right after the tap that made it, and news is looked for often.
 */
export function useBackupSync(): void {
  useEffect(() => {
    // Signed in later in the same visit: each round looks for the session itself.
    const start = setTimeout(() => void backgroundSync(), 4000);
    const every = setInterval(() => {
      if (document.visibilityState === "visible") void backgroundSync();
    }, 120_000);
    // A change made on the other device a moment ago must be here when the driver looks.
    let lastReturn = Date.now();
    const onReturn = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastReturn < RETURN_GAP_MS) return;
      lastReturn = Date.now();
      void backgroundSync();
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") void backgroundSync();
      else onReturn();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    let send: number | undefined;
    const onTouch = () => {
      window.clearTimeout(send);
      send = window.setTimeout(() => {
        if (!isDriving()) void sendChanges();
      }, SEND_AFTER_MS);
    };
    for (const type of ["click", "change"]) document.addEventListener(type, onTouch, true);
    const news = setInterval(() => {
      if (document.visibilityState === "visible" && !isDriving()) void lookForNews();
    }, NEWS_EVERY_MS);
    return () => {
      clearTimeout(start);
      clearInterval(every);
      clearInterval(news);
      window.clearTimeout(send);
      for (const type of ["click", "change"]) document.removeEventListener(type, onTouch, true);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, []);
}
