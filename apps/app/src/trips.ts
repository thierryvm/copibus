/**
 * Trips the driver saved (a special service along several stations, a way to a
 * garage): kept on the phone, and in the encrypted account backup when it is on
 * (backupTrips.ts). Each is its stops in order and the vehicle it was made for.
 */
import { NAV_MAX_STOPS, inNavArea, parseVehicle, type Place, type VehicleKind } from "@copibus/core";

export const TRIPS_KEY = "copibus.gps.trips";
/** Room for the trips of several devices put together: cutting the list would erase trips everywhere. */
const TRIPS_MAX = 200;

export interface SavedTrip {
  readonly id: string;
  readonly name: string;
  readonly stops: readonly Place[];
  readonly vehicle: VehicleKind;
}

function isPlace(v: unknown): v is Place {
  const p = v as Place | null;
  return !!p && typeof p.name === "string" && p.name.length <= 120 && typeof p.detail === "string" && inNavArea(p.lat, p.lon);
}

/** Saved trips, each checked: a damaged entry is dropped, never shown half. */
export function parseTrips(raw: string | null): SavedTrip[] {
  let data: unknown;
  try {
    data = JSON.parse(raw ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const out: SavedTrip[] = [];
  for (const t of data as unknown[]) {
    const o = (t ?? {}) as Record<string, unknown>;
    const vehicle = typeof o.vehicle === "string" ? parseVehicle(o.vehicle) : null;
    if (typeof o.id !== "string" || typeof o.name !== "string" || !vehicle || !Array.isArray(o.stops)) continue;
    const stops = (o.stops as unknown[]).filter(isPlace);
    if (stops.length === 0 || stops.length !== o.stops.length || stops.length > NAV_MAX_STOPS) continue;
    out.push({ id: o.id, name: o.name.slice(0, 60), stops, vehicle });
  }
  return out.slice(0, TRIPS_MAX);
}

export function readTrips(): SavedTrip[] {
  try {
    return parseTrips(window.localStorage.getItem(TRIPS_KEY));
  } catch {
    return [];
  }
}

function writeTrips(trips: readonly SavedTrip[]): boolean {
  try {
    window.localStorage.setItem(TRIPS_KEY, JSON.stringify(trips.slice(0, TRIPS_MAX)));
    return true;
  } catch {
    return false;
  }
}

/** Saves (or replaces, same name) a trip; returns the new list. */
export function saveTrip(name: string, stops: readonly Place[], vehicle: VehicleKind): SavedTrip[] {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 60) || stops.map((s) => s.name).join(" → ").slice(0, 60);
  const others = readTrips().filter((t) => t.name !== clean);
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const list = [{ id, name: clean, stops: [...stops], vehicle }, ...others];
  writeTrips(list);
  return list;
}

export function deleteTrip(id: string): SavedTrip[] {
  const list = readTrips().filter((t) => t.id !== id);
  writeTrips(list);
  return list;
}
