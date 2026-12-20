/**
 * The road each course drives, as the map draws it: the TEC shape laid on the
 * real streets by Valhalla (see core road.ts). Read from maneuvers.json, keyed
 * "routeId:pattern" like the turns. Missing or unreadable, the map draws the
 * TEC shape as before.
 */
import { useEffect, useState } from "react";
import { decodePolyline, roadFromFile, type Road } from "@copibus/core";

/** Roads found in a parsed maneuvers.json; entries that do not read are left out. */
export function parseRoads(data: unknown): Map<string, Road> {
  const out = new Map<string, Road>();
  if (typeof data !== "object" || data === null) return out;
  const lines = (data as { lines?: unknown }).lines;
  if (typeof lines !== "object" || lines === null) return out;
  for (const [routeId, patterns] of Object.entries(lines as Record<string, unknown>)) {
    if (typeof patterns !== "object" || patterns === null) continue;
    for (const [pattern, value] of Object.entries(patterns as Record<string, unknown>)) {
      const road = (value as { road?: unknown } | null)?.road as { polyline?: unknown; steps?: unknown } | undefined;
      if (!road || typeof road.polyline !== "string" || !Array.isArray(road.steps)) continue;
      let pts: [number, number][];
      try {
        pts = decodePolyline(road.polyline, 6);
      } catch {
        continue;
      }
      const parsed = roadFromFile(pts, road.steps);
      if (parsed) out.set(`${routeId}:${pattern}`, parsed);
    }
  }
  return out;
}

/** The courses' drawn roads, keyed "routeId:pattern". */
export function useRoads(): ReadonlyMap<string, Road> {
  const [map, setMap] = useState<ReadonlyMap<string, Road>>(new Map());
  useEffect(() => {
    let alive = true;
    fetch("/data/maneuvers.json")
      .then((r) => (r.ok ? (r.json() as Promise<unknown>) : null))
      .then((data) => {
        if (alive) setMap(parseRoads(data));
      })
      .catch(() => {
        // Offline before the first visit: the TEC shape is drawn instead.
      });
    return () => {
      alive = false;
    };
  }, []);
  return map;
}
