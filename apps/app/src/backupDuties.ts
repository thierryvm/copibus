/**
 * The scanned services inside the account backup. On the phone they all live in one file
 * (`copibus.duties`); merged as one value, a single scan on a new phone would replace every service
 * scanned before. So the backup holds one entry per version, with its "wins over the shipped sheet" flag.
 */
import type { DutyVersion } from "@copibus/core";
import { DUTIES_KEY, DUTY_UPDATES_KEY, parseStored, versionsOverlap } from "./data.ts";
import type { Snapshot } from "./backupSnapshot.ts";
import { DUTIES_HISTORY_KEY, HISTORY_MAX, type HistoryItem } from "./scanSave.ts";

/** Snapshot entry of one scanned version: this prefix, then the version id. Never a storage key. */
export const DUTY_ENTRY = "copibus.duties#";

interface Entry {
  version: DutyVersion;
  update: boolean;
}

function list(raw: string | null): unknown[] {
  try {
    const x: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(x) ? x : [];
  } catch {
    return [];
  }
}

/** One value per version, or null when the file on hand cannot be read (then nothing is known about it). */
export function splitDuties(raw: string | null, updates: string | null): Record<string, string> | null {
  const stored = parseStored(raw);
  if (stored.state === "invalid") return null;
  if (stored.state === "none") return {};
  const wins = new Set(list(updates));
  return Object.fromEntries(stored.versions.map((version) => [DUTY_ENTRY + version.id, JSON.stringify({ version, update: wins.has(version.id) } satisfies Entry)]));
}

function readEntry(v: string): Entry | null {
  try {
    const e = JSON.parse(v) as Entry;
    const ok = parseStored(JSON.stringify({ format: "copibus-duties/1", versions: [e.version] }));
    return ok.state === "ok" ? { version: e.version, update: e.update === true } : null;
  } catch {
    return null;
  }
}

/** The two storage values that hold the versions of a snapshot. */
export function joinDuties(snap: Snapshot): { duties: string | null; updates: string | null } {
  const entries = Object.entries(snap)
    .filter(([k]) => k.startsWith(DUTY_ENTRY))
    .flatMap(([, e]) => (e.v === null ? [] : [readEntry(e.v)]))
    .filter((e): e is Entry => e !== null);
  const updates = entries.filter((e) => e.update).map((e) => e.version.id);
  return {
    duties: entries.length > 0 ? JSON.stringify({ format: "copibus-duties/1", versions: entries.map((e) => e.version) }) : null,
    updates: updates.length > 0 ? JSON.stringify(updates) : null,
  };
}

/** A copy made before the split held the whole file as one value: read it as one entry per version. */
export function upgradeSnapshot(snap: Snapshot): Snapshot {
  const { [DUTIES_KEY]: file, [DUTY_UPDATES_KEY]: updates, ...rest } = snap;
  if (!file?.v) return rest;
  for (const [k, v] of Object.entries(splitDuties(file.v, updates?.v ?? null) ?? {})) rest[k] ??= { v, t: file.t };
  return rest;
}

/**
 * Two phones may each have scanned the same sheet under different ids. Copibus must never hold two
 * candidates for one day: the latest scan stays, the other goes to the history of replaced versions.
 */
export function settleOverlaps(merged: Snapshot, local: Snapshot, remote: Snapshot): void {
  const live = Object.entries(merged).flatMap(([k, e]) => {
    const entry = k.startsWith(DUTY_ENTRY) && e.v !== null ? readEntry(e.v) : null;
    return entry ? [{ k, t: e.t, version: entry.version }] : [];
  });
  live.sort((a, b) => b.t - a.t || a.k.localeCompare(b.k));
  const kept: typeof live = [];
  const lost: HistoryItem[] = [];
  for (const one of live) {
    // A pair that already lived together on one side is not this merge's doing.
    const together = (o: string) => [local, remote].some((s) => typeof s[o]?.v === "string" && typeof s[one.k]?.v === "string");
    if (kept.some((o) => versionsOverlap(o.version, one.version) && !together(o.k))) {
      merged[one.k] = { v: null, t: one.t + 1 };
      lost.push({ replacedAt: new Date(one.t).toISOString(), from: "phone", version: one.version });
    } else kept.push(one);
  }
  if (lost.length > 0) {
    const had = merged[DUTIES_HISTORY_KEY];
    merged[DUTIES_HISTORY_KEY] = { v: joinHistory(JSON.stringify(lost), had?.v ?? null), t: (had?.t ?? 0) + 1 };
  }
}

/** Both histories of replaced versions, newest first, without repeats. */
export function joinHistory(a: string | null, b: string | null): string {
  const all = new Map<string, HistoryItem>();
  for (const x of [...list(a), ...list(b)] as HistoryItem[]) if (x?.version?.id) all.set(`${x.replacedAt}|${x.version.id}`, x);
  return JSON.stringify([...all.values()].sort((x, y) => y.replacedAt.localeCompare(x.replacedAt) || x.version.id.localeCompare(y.version.id)).slice(0, HISTORY_MAX));
}
