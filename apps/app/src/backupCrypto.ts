import { importDataKey, open, parseSealed, seal, type Sealed } from "./vaultCrypto.ts";
import { MAX_SNAPSHOT_BYTES, gunzip, gzip, type Snapshot } from "./backupSnapshot.ts";

/**
 * End-to-end encryption of the account backup (ADR 0018).
 *
 * - One random AES-GCM 256 backup key per account.
 * - It is wrapped by the vault's data key, so only the vault passphrase (or recovery code) gets it back.
 * - Each phone keeps the unwrapped key as a non-extractable CryptoKey in IndexedDB: it syncs on its own
 *   afterwards, and the vault stays closed. The backup key never opens the vault.
 * - The snapshot is gzipped, then sealed; both parts are bound to their role by AES-GCM additional data.
 */

/** 2: erased keys and one entry per scanned version. A build that only knows 1 refuses it instead of losing them. */
export const BACKUP_VERSION = 2;

const AAD = { key: "copibus-backup-v1:key", data: "copibus-backup-v1:data" } as const;

export interface BackupBlob {
  v: 1 | typeof BACKUP_VERSION;
  /** Id of the vault that wrapped the key (random, says nothing of its content); absent in older rows. */
  vaultId?: string;
  wrapped: Sealed;
  data: Sealed;
}

/** A new backup key: the usable key, and the same key wrapped for the account. */
export async function newBackupKey(vaultKey: CryptoKey): Promise<{ key: CryptoKey; wrapped: Sealed }> {
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const wrapped = await seal(vaultKey, raw, AAD.key);
  const key = await importDataKey(raw);
  raw.fill(0);
  return { key, wrapped };
}

/** Unwraps the backup key with an open vault. Throws if the vault is not the one that wrapped it. */
export async function openBackupKey(vaultKey: CryptoKey, wrapped: Sealed): Promise<CryptoKey> {
  const raw = await open(vaultKey, wrapped, AAD.key);
  const key = await importDataKey(raw);
  raw.fill(0);
  return key;
}

export async function sealSnapshot(key: CryptoKey, snap: Snapshot): Promise<Sealed> {
  const text = JSON.stringify(snap);
  if (text.length > MAX_SNAPSHOT_BYTES) throw new Error("backup too large");
  return seal(key, await gzip(text), AAD.data);
}

export async function openSnapshot(key: CryptoKey, box: Sealed): Promise<Snapshot> {
  const parsed: unknown = JSON.parse(await gunzip(await open(key, box, AAD.data)));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("backup is not a snapshot");
  const out: Snapshot = {};
  for (const [k, e] of Object.entries(parsed as Record<string, unknown>)) {
    const o = e as { v?: unknown; t?: unknown } | null;
    if ((typeof o?.v === "string" || o?.v === null) && typeof o.t === "number") out[k] = { v: o.v, t: o.t };
  }
  return out;
}

/** Shape check of a row read from the account; never trusts it further. */
export function parseBackupBlob(x: unknown): BackupBlob | null {
  if (typeof x !== "object" || x === null) return null;
  const o = x as Record<string, unknown>;
  const wrapped = parseSealed(o.wrapped);
  const data = parseSealed(o.data);
  if ((o.v !== 1 && o.v !== BACKUP_VERSION) || !wrapped || !data) return null;
  return { v: o.v, wrapped, data, ...(typeof o.vaultId === "string" ? { vaultId: o.vaultId } : {}) };
}

