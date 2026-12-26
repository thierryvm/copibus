/**
 * Guards around saving a scanned version (Thierry, 2026-12-19: "a scan must
 * never wipe out the work already done"). The shipped catalogue always wins
 * (see combineDuties), so a scan is compared with it; a scan that replaces a
 * version the driver scanned before says so first; and every save keeps the
 * previous file so that it can be undone.
 */
import { parseDutyFile, versionDayMask, type DutyEntry, type DutyVersion } from "@copibus/core";
import { DUTIES_KEY, DUTY_UPDATES_KEY, parseStored, readStorage, readUpdates, versionsOverlap, writeStorage } from "./data.ts";

/** The duties file and the update list as they were before the last scan saved on this phone. */
export const DUTIES_UNDO_KEY = "copibus.duties.before-scan";
/** Versions a scan replaced (scanned earlier, or shipped and updated), newest first: nothing is lost. */
export const DUTIES_HISTORY_KEY = "copibus.duties.history";
export const HISTORY_MAX = 30;

export interface HistoryItem {
  /** ISO time of the save that replaced it. */
  readonly replacedAt: string;
  readonly from: "catalogue" | "phone";
  readonly version: DutyVersion;
}

export function readHistory(): HistoryItem[] {
  try {
    const list: unknown = JSON.parse(readStorage(DUTIES_HISTORY_KEY) ?? "[]");
    return Array.isArray(list) ? (list as HistoryItem[]) : [];
  } catch {
    return [];
  }
}

const KIND: Record<DutyEntry["kind"], string> = { COM: "en ligne", HLP: "à vide", break: "coupure", end: "fin", other: "autre" };

function describe(e: DutyEntry): string {
  return [KIND[e.kind], e.course, e.place].filter(Boolean).join(" ");
}

/**
 * What differs between two versions of one service, task by task (by start
 * time and course), in words a driver reads. Vehicles are left out (the bus of
 * the day changes without the version changing), and so are place names:
 * Mon planning and the binder sheets spell them differently. Waits and tasks
 * without a course number are left out too: Mon planning lists each short wait,
 * the sheet does not, and that made 13 false differences on a sheet that had
 * not changed. When the day starts is compared on its own.
 */
export function versionDifferences(known: DutyVersion, read: DutyVersion): string[] {
  const out: string[] = [];
  if (versionDayMask(known) !== versionDayMask(read) || known.dayCode !== read.dayCode) {
    out.push(`Jours : masque ${versionDayMask(known)} (${known.dayCode}) connu, ${versionDayMask(read)} (${read.dayCode}) lu.`);
  }
  if ((known.validFrom ?? "") !== (read.validFrom ?? "") || (known.validTo ?? "") !== (read.validTo ?? "") || (known.date ?? "") !== (read.date ?? "")) {
    out.push("Période de validité différente.");
  }
  const counts = (e: DutyEntry) => e.kind === "HLP" || e.kind === "end" || (e.course ?? "") !== "";
  // A first task that counts is compared below with the others.
  const [k0] = known.entries;
  const [r0] = read.entries;
  if (k0 && r0 && k0.start !== r0.start && !counts(k0) && !counts(r0)) out.push(`Prise de service : ${k0.start} connue, ${r0.start} lue.`);
  // Several tasks can start at the same minute: keep them all, in order.
  const byStart = (v: DutyVersion) => {
    const map = new Map<string, DutyEntry[]>();
    for (const e of v.entries) if (counts(e)) map.set(e.start, [...(map.get(e.start) ?? []), e]);
    return map;
  };
  const a = byStart(known);
  const b = byStart(read);
  const starts = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x.localeCompare(y));
  for (const start of starts) {
    // Tasks that agree are set aside first; what is left is paired in order.
    const same = (k: DutyEntry, r: DutyEntry) => k.kind === r.kind && (k.course ?? "") === (r.course ?? "");
    const rs = [...(b.get(start) ?? [])];
    const ks = (a.get(start) ?? []).filter((k) => {
      const i = rs.findIndex((r) => same(k, r));
      if (i < 0) return true;
      rs.splice(i, 1);
      return false;
    });
    for (let i = 0; i < Math.max(ks.length, rs.length); i++) {
      const k = ks[i];
      const r = rs[i];
      if (k && !r) out.push(`${start} : ${describe(k)} manque dans la lecture.`);
      else if (r && !k) out.push(`${start} : ${describe(r)} en plus dans la lecture.`);
      else if (k && r) {
        if (k.kind !== r.kind) out.push(`${start} : ${KIND[k.kind]} dans la version connue, ${KIND[r.kind]} dans la lecture.`);
        else if ((k.course ?? "") !== (r.course ?? "")) out.push(`${start} : course ${k.course ?? "aucune"} connue, ${r.course ?? "aucune"} lue.`);
      }
    }
  }
  return out;
}

export interface Clash {
  readonly version: DutyVersion;
  readonly label: string;
  readonly differences: readonly string[];
}

export interface ScanImpact {
  /** Shipped versions the scan matches: they stay in use, the scan only compares. */
  readonly catalogue: readonly Clash[];
  /** Versions scanned before on this phone that saving would replace. */
  readonly replaced: readonly Clash[];
  /** The catalogue already has exactly this: nothing to save. */
  readonly identical: boolean;
}

const sameVersion = (v: DutyVersion, draft: DutyVersion) => (v.service === draft.service && v.id === draft.id) || versionsOverlap(v, draft);
const clash = (v: DutyVersion, draft: DutyVersion): Clash => ({
  version: v,
  label: `${v.service}${v.id.includes("-") ? ` ${v.id.split("-").slice(1).join("-")}` : ""} (masque ${versionDayMask(v)})`,
  differences: versionDifferences(v, draft),
});

/** What saving this version would do, given the stored import and the shipped file. */
export function scanImpact(stored: string | null, bundled: string | null, draft: DutyVersion): ScanImpact {
  const shipped = parseStored(bundled);
  const imported = parseStored(stored);
  const catalogue = shipped.state === "ok" ? shipped.versions.filter((v) => sameVersion(v, draft)).map((v) => clash(v, draft)) : [];
  const replaced = imported.state === "ok" ? imported.versions.filter((v) => v.id === draft.id || versionsOverlap(v, draft)).map((v) => clash(v, draft)) : [];
  return { catalogue, replaced, identical: catalogue.length > 0 && catalogue.every((c) => c.differences.length === 0) };
}

/**
 * Adds a version to the imported file, replacing the ones it would clash with
 * (same id, or same service on the same days and day type), so Copibus never
 * ends up with two candidates. Refuses to overwrite an unreadable file.
 */
export function addToImport(raw: string | null, version: DutyVersion): string {
  const current = parseStored(raw);
  if (raw !== null && current.state !== "ok") throw new Error("stored duties file is unreadable");
  const kept = current.state === "ok" ? current.versions.filter((v) => v.id !== version.id && !versionsOverlap(v, version)) : [];
  const file = { format: "copibus-duties/1", versions: [...kept, version] };
  parseDutyFile(file);
  return JSON.stringify(file);
}

export type StoreResult = { ok: true; next: string } | { ok: false; reason: "unreadable" | "refused" | "invalid" };

/**
 * Saves the version into the phone's duties file. With `update`, the driver
 * said the sheet changed: the version then wins over the shipped one. What it
 * replaces goes to the history, and the previous state is kept for "Annuler".
 */
export function storeScannedVersion(version: DutyVersion, options: { update?: boolean; bundled?: string | null; now?: Date } = {}): StoreResult {
  // Merge with the file as stored now: another tab may have saved meanwhile.
  const stored = readStorage(DUTIES_KEY);
  if (stored !== null && parseStored(stored).state !== "ok") return { ok: false, reason: "unreadable" };
  let next: string;
  try {
    next = addToImport(stored, version);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const impact = scanImpact(stored, options.bundled ?? null, version);
  const replacedAt = (options.now ?? new Date()).toISOString();
  const gone: HistoryItem[] = [
    ...impact.replaced.map((c) => ({ replacedAt, from: "phone" as const, version: c.version })),
    ...(options.update ? impact.catalogue.map((c) => ({ replacedAt, from: "catalogue" as const, version: c.version })) : []),
  ];
  const removedIds = new Set(impact.replaced.map((c) => c.version.id));
  const updatesBefore = readStorage(DUTY_UPDATES_KEY);
  const updates = readUpdates().filter((id) => !removedIds.has(id) && id !== version.id);
  if (options.update) updates.push(version.id);
  const undo = JSON.stringify({ duties: stored, updates: updatesBefore });
  if (!writeStorage(DUTIES_UNDO_KEY, undo)) return { ok: false, reason: "refused" };
  // The file first, then the update list; a failed write puts everything back.
  if (!writeStorage(DUTIES_KEY, next)) {
    writeStorage(DUTIES_UNDO_KEY, null);
    return { ok: false, reason: "refused" };
  }
  if (!writeStorage(DUTY_UPDATES_KEY, updates.length > 0 ? JSON.stringify(updates) : null)) {
    writeStorage(DUTIES_KEY, stored);
    writeStorage(DUTY_UPDATES_KEY, updatesBefore);
    writeStorage(DUTIES_UNDO_KEY, null);
    return { ok: false, reason: "refused" };
  }
  // The history is a bonus: a full phone must not block the save.
  if (gone.length > 0) writeStorage(DUTIES_HISTORY_KEY, JSON.stringify([...gone, ...readHistory()].slice(0, HISTORY_MAX)));
  return { ok: true, next };
}

/** Puts back the file as it was before the last scan; returns it (null: no file), or undefined when there is nothing to undo. */
export function undoLastScan(): string | null | undefined {
  const saved = readStorage(DUTIES_UNDO_KEY);
  if (saved === null) return undefined;
  let previous: { duties: string | null; updates: string | null };
  try {
    previous = JSON.parse(saved) as { duties: string | null; updates: string | null };
  } catch {
    return undefined;
  }
  if (typeof previous !== "object" || previous === null) return undefined;
  if (!writeStorage(DUTIES_KEY, previous.duties ?? null)) return undefined;
  writeStorage(DUTY_UPDATES_KEY, previous.updates ?? null);
  writeStorage(DUTIES_UNDO_KEY, null);
  return previous.duties ?? null;
}
