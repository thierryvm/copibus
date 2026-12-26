/**
 * Speed limits along the courses (speeds.json, OpenStreetMap) and the
 * driver's own corrections, one storage key each so that the account backup
 * merges them one by one. See core speedLimits.ts.
 */
import { useEffect, useMemo, useState } from "react";
import { SPEED_CHOICES, decodePolyline, encodePolyline, parseSpeedRows, type LatLon, type SpeedFix, type SpeedStretch } from "@copibus/core";
import { readStorage, writeStorage } from "./data.ts";

export const SPEED_FIX_PREFIX = "copibus.speedfix.";
const SPEED_FIX_EVENT = "copibus:speedfix";

/** A correction as kept on the phone, with what the driver needs to recognise the place. */
export interface SavedSpeedFix extends SpeedFix {
  /** "Ligne 64, après Louveigné Tilleul". */
  readonly place: string;
  /** What Copibus showed when he reported it; null when it knew nothing. */
  readonly was: number | null;
}

/** Limits of a parsed speeds.json: "routeId:pattern" for courses, "from>to" for empty runs. */
export function parseSpeeds(data: unknown): Map<string, readonly SpeedStretch[]> {
  const out = new Map<string, readonly SpeedStretch[]>();
  if (typeof data !== "object" || data === null) return out;
  const { lines, deadheads } = data as { lines?: unknown; deadheads?: unknown };
  const add = (group: unknown, prefix: string) => {
    if (typeof group !== "object" || group === null) return;
    for (const [key, raw] of Object.entries(group as Record<string, unknown>)) {
      const rows = parseSpeedRows(raw);
      if (rows) out.set(prefix + key, rows);
    }
  };
  if (typeof lines === "object" && lines !== null) for (const [routeId, patterns] of Object.entries(lines as Record<string, unknown>)) add(patterns, `${routeId}:`);
  add(deadheads, "");
  return out;
}

export function useSpeeds(): ReadonlyMap<string, readonly SpeedStretch[]> {
  const [map, setMap] = useState<ReadonlyMap<string, readonly SpeedStretch[]>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch("/data/speeds.json")
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
      .then((data) => {
        if (alive) setMap(parseSpeeds(data));
      })
      .catch(() => {
        // Offline before the first visit: no limit is shown.
      });
    return () => {
      alive = false;
    };
  }, []);
  return map;
}

export function parseSpeedFix(id: string, raw: string | null): SavedSpeedFix | null {
  try {
    const o = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (typeof o !== "object" || o === null || typeof o.path !== "string" || o.path.length > 4000 || typeof o.at !== "number") return null;
    const kmh = typeof o.kmh === "number" && SPEED_CHOICES.includes(o.kmh) ? o.kmh : null;
    const path = decodePolyline(o.path, 6);
    if (path.length < 2) return null;
    return { id, path, kmh, at: o.at, place: typeof o.place === "string" ? o.place.slice(0, 120) : "", was: typeof o.was === "number" ? o.was : null };
  } catch {
    return null;
  }
}

/** Every correction on this device, the latest first. */
export function readSpeedFixes(): SavedSpeedFix[] {
  const out: SavedSpeedFix[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key?.startsWith(SPEED_FIX_PREFIX)) continue;
      const fix = parseSpeedFix(key.slice(SPEED_FIX_PREFIX.length), readStorage(key));
      if (fix) out.push(fix);
    }
  } catch {
    // Storage unavailable: no correction.
  }
  return out.sort((a, b) => b.at - a.at);
}

function store(id: string, value: string | null): boolean {
  const ok = writeStorage(SPEED_FIX_PREFIX + id, value);
  window.dispatchEvent(new Event(SPEED_FIX_EVENT));
  return ok;
}

export function saveSpeedFix(fix: SavedSpeedFix): boolean {
  return store(fix.id, JSON.stringify({ path: encodePolyline(fix.path), kmh: fix.kmh, at: fix.at, place: fix.place, was: fix.was }));
}

/** One tap on the road: the place is kept, the right limit is chosen later. Null when the phone refused. */
export function reportSpeed(path: readonly LatLon[], place: string, was: number | null, now = Date.now()): SavedSpeedFix | null {
  if (path.length < 2) return null;
  const fix: SavedSpeedFix = { id: now.toString(36), path, kmh: null, at: now, place, was };
  return saveSpeedFix(fix) ? fix : null;
}

export function removeSpeedFix(id: string): boolean {
  return store(id, null);
}

/** The corrections, kept fresh in this tab and when another one changes them. */
export function useSpeedFixes(): readonly SavedSpeedFix[] {
  const [n, setN] = useState(0);
  useEffect(() => {
    const bump = () => setN((x) => x + 1);
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith(SPEED_FIX_PREFIX)) bump();
    };
    window.addEventListener(SPEED_FIX_EVENT, bump);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SPEED_FIX_EVENT, bump);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- n says when the storage changed
  return useMemo(() => readSpeedFixes(), [n]);
}
