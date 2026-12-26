import { DUTY_ENTRY, joinDuties, joinHistory, settleOverlaps, splitDuties } from "./backupDuties.ts";
import { TRIP_ENTRY, joinTrips, splitTrips } from "./backupTrips.ts";
import { TRIPS_KEY } from "./trips.ts";

/**
 * What the account backup (ADR 0018) keeps of the phone: the driver's settings, services, planning,
 * hours and corrections. One entry per storage key, each with the time it last changed on a phone,
 * so two phones merge key by key and the newest value wins. A key erased on a phone leaves a marker
 * (value null), so the erasure follows too instead of coming back from the account copy.
 *
 * Left out on purpose: the sign-in session, the vault (it has its own account copy), anything that
 * can be rebuilt (prepared offline days, voice-ready flags) and the "undo last scan" copy.
 */

const EXACT: ReadonlySet<string> = new Set([
  "copibus.drive.everyStop",
  "copibus.drive.liveBuses",
  "copibus.drive.speedNotice",
  "copibus.prepare.auto",
  "copibus.depot.sprimont",
  "copibus.voice.name",
  "copibus.voice.speed",
  "copibus.voice.loudness",
  "copibus.voice.ownerCode",
  "copibus.eve.presence",
  "copibus.drive.mapTheme",
  "copibus.screen.on",
  "copibus.duties",
  "copibus.duties.updates",
  "copibus.duties.history",
  "copibus.freeCourse",
  TRIPS_KEY,
]);

/** Stored as one file on the phone, one entry per version in the snapshot (see backupDuties.ts). */
const DUTIES = "copibus.duties";
const DUTY_UPDATES = "copibus.duties.updates";
const DUTY_HISTORY = "copibus.duties.history";
const DUTY_FILE: ReadonlySet<string> = new Set([DUTIES, DUTY_UPDATES, TRIPS_KEY]);

const PREFIXES: readonly string[] = [
  "copibus.service.",
  "copibus.version.",
  "copibus.plan.",
  "copibus.planlog.",
  "copibus.hours.",
  "copibus.fix.",
  "copibus.speedfix.",
  "copibus.guide.",
];

/** Bookkeeping of this module: where this phone stands against the account copy. Never backed up. */
export const BACKUP_META_KEY = "copibus.backup.meta";

/** Above this, the snapshot is refused rather than sent (the database row is capped too). */
export const MAX_SNAPSHOT_BYTES = 2 * 1024 * 1024;

export function isBackedUp(key: string): boolean {
  return EXACT.has(key) || PREFIXES.some((p) => key.startsWith(p));
}

/** Snapshot keys are the storage keys, except the scanned services and the saved trips: one entry each. */
function isSnapKey(key: string): boolean {
  return key.startsWith(DUTY_ENTRY) || key.startsWith(TRIP_ENTRY) || (isBackedUp(key) && !DUTY_FILE.has(key));
}

export interface SnapEntry {
  /** null: erased. */
  v: string | null;
  /** Epoch ms of the last change, on the phone that made it. */
  t: number;
}
export type Snapshot = Record<string, SnapEntry>;

export type VaultMatch = "ok" | "unknown" | "old" | "gone";

/** Hash of an erased key. */
const GONE = "";
/** Date of a value nobody dated: any dated one wins over it. */
const OLDEST = 1;

export interface BackupMeta {
  /** `updated_at` of the account row this phone last saw: a push only replaces that exact version. */
  rev: string | null;
  /** The account this bookkeeping belongs to: another driver signing in here starts clean. */
  user?: string;
  /** Does the account's vault open this backup? "unknown" until the vault has been opened once. */
  vault?: VaultMatch;
  /** Per key: hash of the value last seen (GONE once erased) and when it changed. */
  keys: Record<string, { h: string; t: number }>;
  lastOkAt?: number;
  lastError?: string;
  /** Signed in, and the account holds a backup this device has not opened yet: « Retrouver » is waiting. */
  waiting?: boolean;
  /** The driver signed out on purpose: a backup at rest is then no surprise. */
  signedOut?: boolean;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

/** The same bookkeeping with the last error cleared (and the time of the last success, if given). */
export function ok(meta: BackupMeta, rev: string | null, at = Date.now()): BackupMeta {
  const next: BackupMeta = { ...meta, rev, lastOkAt: at };
  delete next.lastError;
  delete next.signedOut;
  delete next.waiting;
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

/** What the phone holds now, by snapshot key; `unread`: entries of a damaged file, of which nothing is known. */
function readPhone(store: Store): { values: Map<string, string>; unread: readonly string[] } {
  const values = new Map<string, string>();
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    const v = k && isSnapKey(k) ? store.getItem(k) : null;
    if (k && v !== null) values.set(k, v);
  }
  const duties = splitDuties(store.getItem(DUTIES), store.getItem(DUTY_UPDATES));
  for (const [k, v] of Object.entries(duties ?? {})) values.set(k, v);
  const trips = splitTrips(store.getItem(TRIPS_KEY));
  for (const [k, v] of Object.entries(trips ?? {})) values.set(k, v);
  return { values, unread: [...(duties ? [] : [DUTY_ENTRY]), ...(trips ? [] : [TRIP_ENTRY])] };
}

/**
 * The phone's current snapshot, and the bookkeeping that goes with it. With `restoring`, what is
 * missing here was never erased by the driver: it is about to come back. On a device that never synced,
 * what was already there has no known date: it must not pass for newer than the account's copy.
 */
export function gatherSnapshot(store: Store, meta: BackupMeta, now = Date.now(), restoring = false): { snap: Snapshot; meta: BackupMeta } {
  const undated = restoring && Object.keys(meta.keys).length === 0 ? OLDEST : now;
  const snap: Snapshot = {};
  const keys: BackupMeta["keys"] = {};
  const { values, unread } = readPhone(store);
  // Bookkeeping of the time when the services were one single value: keep its date.
  const file = store.getItem(DUTIES);
  const whole = meta.keys[DUTIES];
  const fileTime = file !== null && whole?.h === hashValue(file) ? whole.t : now;
  for (const [k, v] of values) {
    const h = hashValue(v);
    const known = meta.keys[k];
    const t = known ? (known.h === h ? known.t : Math.max(now, known.t + 1)) : k.startsWith(DUTY_ENTRY) ? fileTime : undated;
    snap[k] = { v, t };
    keys[k] = { h, t };
  }
  const missing = Object.entries(meta.keys).filter(([k]) => isSnapKey(k) && !values.has(k));
  // Everything vanished at once: the phone lost its storage, the driver did not erase it all.
  const lost = values.size === 0 && missing.filter(([, m]) => m.h !== GONE).length > 2;
  if (!restoring && !lost) {
    for (const [k, m] of missing) {
      if (unread.some((p) => k.startsWith(p))) continue;
      const t = m.h === GONE ? m.t : Math.max(now, m.t + 1);
      snap[k] = { v: null, t };
      keys[k] = { h: GONE, t };
    }
  }
  return { snap, meta: { ...meta, keys } };
}

/** True when a backed-up value changed on this device since the last round: worth sending now. */
export function hasUnsent(store: Store): boolean {
  const meta = readMeta(store);
  if (meta.lastOkAt === undefined) return false;
  const { meta: now } = gatherSnapshot(store, meta);
  return Object.entries(now.keys).some(([k, { t }]) => meta.keys[k]?.t !== t);
}

/** Key by key, the newest wins; a tie keeps this phone's value. Returns what to write (or erase) here. */
export function mergeSnapshots(local: Snapshot, remote: Snapshot): { merged: Snapshot; take: string[] } {
  const merged: Snapshot = { ...local };
  for (const [k, r] of Object.entries(remote)) {
    if (!isSnapKey(k) || (typeof r?.v !== "string" && r?.v !== null) || typeof r.t !== "number") continue;
    const l = local[k];
    if (k === DUTY_HISTORY && l?.v && r.v && l.v !== r.v) {
      const v = joinHistory(l.v, r.v);
      merged[k] = v === r.v ? r : v === l.v && l.t > r.t ? l : { v, t: Math.max(l.t, r.t) + 1 };
    } else if (!l || r.t > l.t) merged[k] = r;
  }
  settleOverlaps(merged, local, remote);
  const take = Object.keys(merged).filter((k) => (merged[k]?.v ?? null) !== (local[k]?.v ?? null));
  return { merged, take };
}

/** True when the account copy already holds everything in `snap`. */
export function covers(remote: Snapshot, snap: Snapshot): boolean {
  return Object.entries(snap).every(([k, e]) => remote[k]?.t === e.t && remote[k]?.v === e.v);
}

/** Writes (or erases) what the account copy decided and records it as seen. */
export function applyRemote(store: Store, meta: BackupMeta, merged: Snapshot, take: readonly string[]): BackupMeta {
  const put = (k: string, v: string | null) => (v === null ? store.removeItem(k) : store.setItem(k, v));
  if (take.some((k) => k.startsWith(DUTY_ENTRY))) {
    const { duties, updates } = joinDuties(merged);
    put(DUTIES, duties);
    put(DUTY_UPDATES, updates);
  }
  if (take.some((k) => k.startsWith(TRIP_ENTRY))) put(TRIPS_KEY, joinTrips(merged));
  const keys = { ...meta.keys };
  for (const k of take) {
    const e = merged[k];
    if (!e) continue;
    if (!k.startsWith(DUTY_ENTRY) && !k.startsWith(TRIP_ENTRY)) put(k, e.v);
  }
  for (const [k, e] of Object.entries(merged)) keys[k] = { h: e.v === null ? GONE : hashValue(e.v), t: e.t };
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
