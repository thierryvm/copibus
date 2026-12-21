import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect } from "react";
import { getClient, hasStoredSession } from "./authClient.ts";
import { BACKUP_VERSION, openSnapshot, parseBackupBlob, sealSnapshot, type BackupBlob } from "./backupCrypto.ts";
import { loadBackupKey } from "./backupKeyStore.ts";
import { applyRemote, covers, gatherSnapshot, mergeSnapshots, ok, readMeta, writeMeta, type BackupMeta } from "./backupSnapshot.ts";
import type { Sealed } from "./vaultCrypto.ts";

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

/**
 * One round: read the account copy, take what is newer there, send what is newer here.
 * Retries when another phone wrote in between (the merge is key by key, so nothing is lost).
 */
export async function syncBackup(sb: SupabaseClient, userId: string, key: CryptoKey, wrapped: Sealed | null = null): Promise<SyncResult> {
  const store = window.localStorage;
  let pulled = 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const row = await fetchBackupRow(sb, userId);
    let meta = readMeta(store);
    const gathered = gatherSnapshot(store, meta);
    meta = gathered.meta;
    let merged = gathered.snap;
    if (row) {
      let remote;
      try {
        remote = await openSnapshot(key, row.blob.data);
      } catch {
        return { kind: "wrong-key" };
      }
      const m = mergeSnapshots(gathered.snap, remote);
      merged = m.merged;
      meta = applyRemote(store, meta, m.merged, m.take);
      pulled += m.take.length;
      if (covers(remote, merged)) {
        writeMeta(store, ok(meta, row.updatedAt));
        return { kind: "ok", pulled, pushed: false };
      }
    }
    const blob: BackupBlob = { v: BACKUP_VERSION, wrapped: row?.blob.wrapped ?? wrapped ?? fail(), data: await sealSnapshot(key, merged) };
    const rev = await pushRow(sb, userId, blob, row?.updatedAt ?? null);
    if (rev !== "conflict") {
      writeMeta(store, ok(meta, rev));
      return { kind: "ok", pulled, pushed: true };
    }
    writeMeta(store, meta);
  }
  throw new Error("backup busy");
}

function fail(): never {
  throw new Error("no wrapped backup key");
}

let running: Promise<void> | null = null;

/** Background round for a phone that already holds its key; silent on failure (the card shows it). */
export function backgroundSync(): Promise<void> {
  running ??= (async () => {
    try {
      if (!hasStoredSession() || navigator.onLine === false) return;
      const sb = await getClient();
      const { data } = await sb.auth.getSession();
      const userId = data.session?.user.id;
      if (!userId) return;
      const key = await loadBackupKey(userId);
      if (!key) return;
      const res = await syncBackup(sb, userId, key);
      if (res.kind === "wrong-key") setError("wrong-key");
    } catch (e) {
      setError(e instanceof Error ? e.message.slice(0, 80) : "error");
    } finally {
      running = null;
    }
  })();
  return running;
}

function setError(lastError: string): void {
  const meta: BackupMeta = readMeta(window.localStorage);
  writeMeta(window.localStorage, { ...meta, lastError });
}

/** Keeps the backup current while the app is open: at start, every 2 minutes, and when it leaves the screen. */
export function useBackupSync(): void {
  useEffect(() => {
    if (!hasStoredSession()) return;
    const start = setTimeout(() => void backgroundSync(), 4000);
    const every = setInterval(() => {
      if (document.visibilityState === "visible") void backgroundSync();
    }, 120_000);
    const onHide = () => {
      if (document.visibilityState === "hidden") void backgroundSync();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearTimeout(start);
      clearInterval(every);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, []);
}
