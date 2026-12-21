/**
 * What the account backup (ADR 0018) keeps of the phone: the driver's settings, services, planning,
 * hours and corrections. One entry per storage key, each with the time it last changed on a phone,
 * so two phones merge key by key and the newest value wins.
 *
 * Left out on purpose: the sign-in session, the vault (it has its own account copy), anything that
 * can be rebuilt (prepared offline days, voice-ready flags) and the "undo last scan" copy.
 */

const EXACT: ReadonlySet<string> = new Set([
  "copibus.drive.everyStop",
  "copibus.prepare.auto",
  "copibus.depot.sprimont",
  "copibus.voice.name",
  "copibus.voice.speed",
  "copibus.voice.ownerCode",
  "copibus.eve.presence",
  "copibus.drive.mapTheme",
  "copibus.duties",
  "copibus.duties.updates",
  "copibus.duties.history",
  "copibus.freeCourse",
]);

const PREFIXES: readonly string[] = [
  "copibus.service.",
  "copibus.version.",
  "copibus.plan.",
  "copibus.planlog.",
  "copibus.hours.",
  "copibus.fix.",
  "copibus.guide.",
];

/** Bookkeeping of this module: where this phone stands against the account copy. Never backed up. */
export const BACKUP_META_KEY = "copibus.backup.meta";

/** Above this, the snapshot is refused rather than sent (the database row is capped too). */
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

export function isBackedUp(key: string): boolean {
  return EXACT.has(key) || PREFIXES.some((p) => key.startsWith(p));
}

export interface SnapEntry {
  v: string;
  /** Epoch ms of the last change, on the phone that made it. */
  t: number;
}
export type Snapshot = Record<string, SnapEntry>;

export interface BackupMeta {
  /** `updated_at` of the account row this phone last saw: a push only replaces that exact version. */
  rev: string | null;
  /** Per key: hash of the value last seen and when it changed. */
  keys: Record<string, { h: string; t: number }>;
  lastOkAt?: number;
  lastError?: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "key" | "length">;

/** The same bookkeeping with the last error cleared (and the time of the last success, if given). */
export function ok(meta: BackupMeta, rev: string | null, at = Date.now()): BackupMeta {
  const next: BackupMeta = { ...meta, rev, lastOkAt: at };
  delete next.lastError;
  return next;
}

/** FNV-1a: only spots a change, nothing secret. */
export function hashValue(v: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < v.length; i++) {
    h ^= v.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${v.length}`;
}

export function readMeta(store: Store): BackupMeta {
  try {
    const m = JSON.parse(store.getItem(BACKUP_META_KEY) ?? "null") as BackupMeta | null;
    if (m && typeof m === "object" && typeof m.keys === "object" && m.keys !== null) return { ...m, rev: typeof m.rev === "string" ? m.rev : null };
  } catch {
    // Unreadable bookkeeping: start over, the merge stays safe (newest value still wins).
  }
  return { rev: null, keys: {} };
}

export function writeMeta(store: Store, meta: BackupMeta): void {
  try {
    store.setItem(BACKUP_META_KEY, JSON.stringify(meta));
  } catch {
    // Full or blocked storage: the next run recomputes it.
  }
}

/** The phone's current snapshot, and the bookkeeping that goes with it. */
export function gatherSnapshot(store: Store, meta: BackupMeta, now = Date.now()): { snap: Snapshot; meta: BackupMeta } {
  const snap: Snapshot = {};
  const keys: BackupMeta["keys"] = {};
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (!k || !isBackedUp(k)) continue;
    const v = store.getItem(k);
    if (v === null) continue;
    const h = hashValue(v);
    const known = meta.keys[k];
    const t = known && known.h === h ? known.t : now;
    snap[k] = { v, t };
    keys[k] = { h, t };
  }
  return { snap, meta: { ...meta, keys } };
}

/** Key by key, the newest wins; a tie keeps this phone's value. Returns what to write here. */
export function mergeSnapshots(local: Snapshot, remote: Snapshot): { merged: Snapshot; take: string[] } {
  const merged: Snapshot = { ...local };
  const take: string[] = [];
  for (const [k, r] of Object.entries(remote)) {
    if (!isBackedUp(k) || typeof r?.v !== "string" || typeof r.t !== "number") continue;
    const l = local[k];
    if (!l || r.t > l.t) {
      merged[k] = r;
      if (!l || l.v !== r.v) take.push(k);
    }
  }
  return { merged, take };
}

/** True when the account copy already holds everything in `snap`. */
export function covers(remote: Snapshot, snap: Snapshot): boolean {
  return Object.entries(snap).every(([k, e]) => remote[k]?.t === e.t && remote[k]?.v === e.v);
}

/** Writes the values taken from the account copy and records them as seen. */
export function applyRemote(store: Store, meta: BackupMeta, merged: Snapshot, take: readonly string[]): BackupMeta {
  const keys = { ...meta.keys };
  for (const k of take) {
    const e = merged[k];
    if (!e) continue;
    store.setItem(k, e.v);
    keys[k] = { h: hashValue(e.v), t: e.t };
  }
  return { ...meta, keys };
}

/** Compressed with gzip before sealing: planning logs repeat a lot. */
export async function gzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).text();
}
