import { useEffect, useState } from "react";
import type { DutyEntry } from "@copibus/core";
import { readStorage, writeStorage } from "./data.ts";

/**
 * The driver's own corrections of a course, found on the road: a wrong film,
 * the real platform, a note. Kept on this device only, per service version
 * and step, so they come back every day that version runs. TEC times and
 * stops are never corrected here: the GTFS stays the reference.
 */
export interface Correction {
  readonly film?: string;
  readonly platform?: string;
  readonly note?: string;
  /** When the driver saved it (ISO), for the export. */
  readonly at: string;
}

export const FIX_KEY_PREFIX = "copibus.fix.";
const FIX_EVENT = "copibus:fix";

/** One key per step; the start time guards against a version whose steps moved. */
export function fixKey(versionId: string, index: number, start: string): string {
  return `${FIX_KEY_PREFIX}${versionId}.${index}.${start.replace(":", "")}`;
}

export function parseCorrection(raw: string | null): Correction | null {
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const o = v as Record<string, unknown>;
    const text = (x: unknown) => (typeof x === "string" && x.trim() !== "" ? x.trim().slice(0, 200) : undefined);
    const film = text(o.film);
    const platform = text(o.platform);
    const note = text(o.note);
    if (film === undefined && platform === undefined && note === undefined) return null;
    return { ...(film && { film }), ...(platform && { platform }), ...(note && { note }), at: typeof o.at === "string" ? o.at : "" };
  } catch {
    return null;
  }
}

export function readCorrection(versionId: string, index: number, start: string): Correction | null {
  return parseCorrection(readStorage(fixKey(versionId, index, start)));
}

/** Saves (or, with null, removes) a correction; false when the device refused to store it. */
export function saveCorrection(versionId: string, index: number, start: string, fix: { film?: string | undefined; platform?: string | undefined; note?: string | undefined } | null, now: Date = new Date()): boolean {
  const clean = fix === null ? null : parseCorrection(JSON.stringify({ ...fix, at: now.toISOString() }));
  const ok = writeStorage(fixKey(versionId, index, start), clean === null ? null : JSON.stringify(clean));
  window.dispatchEvent(new Event(FIX_EVENT));
  return ok;
}

/** The corrections of one version, by step index. */
export function readCorrections(versionId: string, entries: readonly DutyEntry[]): Map<number, Correction> {
  const out = new Map<number, Correction>();
  entries.forEach((e, i) => {
    const fix = readCorrection(versionId, i, e.start);
    if (fix) out.set(i, fix);
  });
  return out;
}

/**
 * The entries as the driver corrected them: his film replaces the sheet's
 * (with its route mention, which belonged to the old film), and the platform
 * and note go first in the step note, which Ève reads at the announcement.
 */
export function applyCorrections(entries: readonly DutyEntry[], fixes: ReadonlyMap<number, Correction>): DutyEntry[] {
  return entries.map((entry, i) => {
    const fix = fixes.get(i);
    if (!fix) return entry;
    const notes = [fix.platform ? `Quai sur place : ${fix.platform}` : null, fix.note ?? null, entry.note ?? null].filter((n): n is string => n !== null);
    const patched: DutyEntry = { ...entry, ...(notes.length > 0 && { note: notes.join(". ") }) };
    if (fix.film === undefined) return patched;
    const rest: DutyEntry = { ...patched, film: fix.film };
    delete (rest as { via?: string }).via;
    return rest;
  });
}

/** Every correction on this device, for the export: "versionId.index.hhmm" → correction. */
export function allCorrections(): Array<{ key: string; fix: Correction }> {
  const out: Array<{ key: string; fix: Correction }> = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(FIX_KEY_PREFIX)) continue;
      const fix = parseCorrection(readStorage(key));
      if (fix) out.push({ key: key.slice(FIX_KEY_PREFIX.length), fix });
    }
  } catch {
    // Storage unavailable: nothing to export.
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

/** A spreadsheet of the corrections (semicolon CSV, as the planning export). */
export function correctionsCsv(list: ReadonlyArray<{ key: string; fix: Correction }>): string {
  const cell = (s: string) => (/[;"\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const rows = list.map(({ key, fix }) => {
    const parts = key.split(".");
    const hhmm = parts.pop() ?? "";
    const index = parts.pop() ?? "";
    const version = parts.join(".");
    return [version, String(Number(index) + 1), `${hhmm.slice(0, 2)}:${hhmm.slice(2)}`, fix.film ?? "", fix.platform ?? "", fix.note ?? "", fix.at].map(cell).join(";");
  });
  return ["version;étape;heure;girouette;quai;note;corrigé le", ...rows].join("\n") + "\n";
}

/** A number that grows whenever a correction changes, in this tab or another. */
export function useCorrections(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const bump = () => setN((x) => x + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith(FIX_KEY_PREFIX)) bump();
    };
    window.addEventListener(FIX_EVENT, bump);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(FIX_EVENT, bump);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return n;
}
