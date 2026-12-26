/**
 * The saved GPS trips inside the account backup: one entry per trip, like the scanned services
 * (backupDuties.ts). Merged as one single list, a trip saved on the PC would erase those of the phone.
 */
import type { Snapshot } from "./backupSnapshot.ts";
import { parseTrips } from "./trips.ts";

/** Snapshot entry of one saved trip: this prefix, then its id. Never a storage key. */
export const TRIP_ENTRY = "copibus.gps.trips#";

/** One value per trip, or null when the list on hand is damaged, even partly: a trip missing from it was not erased. */
export function splitTrips(raw: string | null): Record<string, string> | null {
  if (raw === null) return {};
  let whole: unknown;
  try {
    whole = JSON.parse(raw);
  } catch {
    return null;
  }
  const trips = parseTrips(raw);
  if (!Array.isArray(whole) || trips.length !== whole.length) return null;
  return Object.fromEntries(trips.map((t) => [TRIP_ENTRY + t.id, JSON.stringify(t)]));
}

/** The storage value that holds the trips of a snapshot, the latest saved first (an id starts with its time). */
export function joinTrips(snap: Snapshot): string | null {
  const trips = Object.entries(snap)
    .filter(([k, e]) => k.startsWith(TRIP_ENTRY) && e.v !== null)
    .flatMap(([, e]) => parseTrips(`[${e.v ?? ""}]`))
    .sort((a, b) => (a.id < b.id ? 1 : -1));
  return trips.length > 0 ? JSON.stringify(trips) : null;
}
