/**
 * Free GPS ("aller à une adresse"): what the phone and the server share.
 * A place found by the geocoder (Photon), a route computed for the bus
 * (Valhalla, bus costing with BUS_DIMENSIONS), both checked strictly here so
 * that nothing malformed from an outside service ever reaches the screen.
 */
import { lineLength } from "./drive.ts";
import { haversine, type LatLon } from "./geo.ts";
import { TURN_PASSED_M, isAnnounced, type TurnManeuver } from "./guidance.ts";
import { decodePolyline } from "./network.ts";

/** Where free GPS works: Belgium and its borders (south Limburg, Aachen, Luxembourg). */
export const NAV_AREA = { south: 49.4, north: 51.6, west: 2.5, east: 6.5 } as const;

export const PLACE_QUERY_MIN = 2;
export const PLACE_QUERY_MAX = 120;
/** A route longer than this is refused: the GPS is for the region, not for a trip abroad. */
export const NAV_MAX_KM = 400;
/** Stops of one trip, the destination included (a special service along several stations). */
export const NAV_MAX_STOPS = 9;

export interface Place {
  /** Shown first: "Rue Haftay", "Liège-Guillemins". */
  readonly name: string;
  /** Shown under it: "4910 Theux". */
  readonly detail: string;
  readonly lat: number;
  readonly lon: number;
}

export interface NavRoute {
  /** The road the bus drives, [lat, lon]. */
  readonly line: readonly LatLon[];
  /** Turns along `line`, in metres, for Ève's calls (same frame as the GPS match). */
  readonly maneuvers: readonly TurnManeuver[];
  /** Metres. */
  readonly lengthM: number;
  /** Seconds, as Valhalla estimates them for the bus. */
  readonly durationS: number;
  /** Metres along `line` where each stop of the trip is reached, the last one being the destination. */
  readonly legEnds: readonly number[];
}

export function inNavArea(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= NAV_AREA.south &&
    lat <= NAV_AREA.north &&
    lon >= NAV_AREA.west &&
    lon <= NAV_AREA.east
  );
}

/** "50.5103,5.7116" → [50.5103, 5.7116], or null when malformed or outside the area. */
export function parseLatLonParam(raw: string | null): LatLon | null {
  if (!raw || raw.length > 40) return null;
  const m = /^(-?\d{1,3}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)$/.exec(raw);
  if (!m) return null;
  const lat = Number(m[1]);
  const lon = Number(m[2]);
  return inNavArea(lat, lon) ? [lat, lon] : null;
}

/** "50.51034,5.71162" with 5 decimals (about 1 m): enough for a route, no more. */
export function latLonParam(p: LatLon): string {
  return `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
}

/**
 * The search text as sent: trimmed, single spaces, no control characters,
 * PLACE_QUERY_MIN to PLACE_QUERY_MAX characters; null otherwise.
 */
export function cleanPlaceQuery(raw: string | null): string | null {
  if (raw === null) return null;
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is removed
  const q = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (q.length < PLACE_QUERY_MIN || q.length > PLACE_QUERY_MAX) return null;
  return q;
}

const str = (v: unknown, max = 120): string | null => (typeof v === "string" && v.trim().length > 0 ? v.trim().slice(0, max) : null);

/** Places from a Photon GeoJSON answer, inside NAV_AREA only, without duplicates. */
export function parsePhotonPlaces(json: unknown, limit = 8): Place[] {
  const features = (json as { features?: unknown } | null)?.features;
  if (!Array.isArray(features)) return [];
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const f of features as unknown[]) {
    if (out.length >= limit) break;
    const coords = (f as { geometry?: { coordinates?: unknown } } | null)?.geometry?.coordinates;
    const p = ((f as { properties?: unknown } | null)?.properties ?? {}) as Record<string, unknown>;
    if (!Array.isArray(coords) || typeof coords[0] !== "number" || typeof coords[1] !== "number") continue;
    const [lon, lat] = coords as [number, number];
    if (!inNavArea(lat, lon)) continue;
    const street = str(p.street);
    const number = str(p.housenumber, 12);
    const name = str(p.name) ?? (street ? `${street}${number ? ` ${number}` : ""}` : null);
    if (!name) continue;
    const place = [str(p.postcode, 10), str(p.city) ?? str(p.district) ?? str(p.county)].filter(Boolean).join(" ");
    const lead = p.name && street && str(p.name) !== street ? `${street}${number ? ` ${number}` : ""}` : "";
    const detail = [lead, place].filter(Boolean).join(", ");
    const key = `${name}|${detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, detail, lat, lon });
  }
  return out;
}

/** Valhalla maneuver types that are the trip's start or arrival: Ève has her own words for those. */
const START_OR_END = new Set([1, 2, 3, 4, 5, 6]);

interface ValhallaManeuver {
  type?: unknown;
  begin_shape_index?: unknown;
  street_names?: unknown;
  begin_street_names?: unknown;
  roundabout_exit_count?: unknown;
  sign?: { exit_toward_elements?: unknown };
}

const firstName = (v: unknown): string | null => (Array.isArray(v) ? str((v as unknown[])[0], 80) : null);

/** The street a maneuver leads onto: its first name ("Avenue Paola" before "N666"). */
function streetOf(m: ValhallaManeuver): string | null {
  return firstName(m.begin_street_names) ?? firstName(m.street_names);
}

/** Where a roundabout exit leads: the street of the exit maneuver, else the sign ("Esneux"). */
function roundaboutToward(m: ValhallaManeuver, next: ValhallaManeuver | undefined): string | null {
  const sign = Array.isArray(m.sign?.exit_toward_elements) ? (m.sign.exit_toward_elements as unknown[]) : [];
  const toward = str((sign[0] as { text?: unknown } | undefined)?.text, 80);
  return (next?.type === 27 ? streetOf(next) : null) ?? toward;
}

/** Metres walked along `line` at each of its points. */
function walked(line: readonly LatLon[]): number[] {
  const out: number[] = [0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    out.push((out[i - 1] ?? 0) + (a && b ? haversine(a, b) : 0));
  }
  return out;
}

/**
 * A Valhalla /route answer (one or more legs, shape precision 6) as one line
 * with its turns placed in metres along it. Null when the answer is not a
 * usable route (no shape, absurd length).
 */
export function valhallaToNavRoute(json: unknown): NavRoute | null {
  const trip = (json as { trip?: unknown } | null)?.trip as
    | { legs?: unknown; summary?: { length?: unknown; time?: unknown } }
    | undefined;
  if (!trip || !Array.isArray(trip.legs)) return null;
  const line: LatLon[] = [];
  const maneuvers: TurnManeuver[] = [];
  const legEnds: number[] = [];
  for (const leg of trip.legs as unknown[]) {
    const shape = (leg as { shape?: unknown } | null)?.shape;
    if (typeof shape !== "string" || shape.length === 0 || shape.length > 2_000_000) return null;
    let pts: [number, number][];
    try {
      pts = decodePolyline(shape, 6);
    } catch {
      return null;
    }
    // Legs share their joint point: drop the repeat so indices stay aligned.
    const offset = line.length > 0 ? line.length - 1 : 0;
    line.push(...(line.length > 0 ? pts.slice(1) : pts));
    const dist = walked(line);
    legEnds.push(Math.round(dist[dist.length - 1] ?? 0));
    const list = (leg as { maneuvers?: unknown }).maneuvers;
    if (!Array.isArray(list)) continue;
    const items = list as ValhallaManeuver[];
    items.forEach((raw, i) => {
      if (typeof raw?.type !== "number" || typeof raw.begin_shape_index !== "number") return;
      if (START_OR_END.has(raw.type)) return;
      const along = dist[Math.min(dist.length - 1, Math.max(0, raw.begin_shape_index + offset))];
      if (along === undefined) return;
      const street = raw.type === 26 ? (streetOf(raw) ?? roundaboutToward(raw, items[i + 1])) : streetOf(raw);
      const exit = typeof raw.roundabout_exit_count === "number" && raw.roundabout_exit_count > 0 ? Math.round(raw.roundabout_exit_count) : undefined;
      maneuvers.push({ type: raw.type, along: Math.round(along), street, ...(raw.type === 26 && exit ? { exit } : {}) });
    });
  }
  if (line.length < 2) return null;
  const lengthM = lineLength(line);
  if (lengthM > NAV_MAX_KM * 1000) return null;
  const time = typeof trip.summary?.time === "number" && Number.isFinite(trip.summary.time) ? trip.summary.time : lengthM / 11;
  return { line, maneuvers: maneuvers.sort((a, b) => a.along - b.along), lengthM: Math.round(lengthM), durationS: Math.round(time), legEnds };
}

/** Seconds left from `along`, in proportion to the distance left (Valhalla's bus estimate). */
export function remainingSeconds(route: NavRoute, along: number | null): number {
  if (route.lengthM <= 0) return 0;
  const done = along === null ? 0 : Math.min(Math.max(along, 0), route.lengthM);
  return Math.round(route.durationS * (1 - done / route.lengthM));
}

/** Within this distance of the end, the bus has arrived. */
export const NAV_ARRIVED_M = 30;
/** Off the route this far for REROUTE_AFTER_MS, the route is computed again from the bus. */
export const REROUTE_OFF_M = 60;
export const REROUTE_AFTER_MS = 8_000;
/** Never ask for a new route more often than this. */
export const REROUTE_MIN_GAP_MS = 20_000;

/** Whether to ask for a new route now. */
export function shouldReroute(offM: number | null, offSinceMs: number | null, lastRouteAtMs: number, nowMs: number): boolean {
  if (offM === null || offM <= REROUTE_OFF_M || offSinceMs === null) return false;
  return nowMs - offSinceMs >= REROUTE_AFTER_MS && nowMs - lastRouteAtMs >= REROUTE_MIN_GAP_MS;
}

const fold = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Places the app already knows (TEC stops of the depot's lines, depots) that
 * hold every word of the query: found offline, before any outside search.
 */
export function searchKnownPlaces(query: string, known: readonly Place[], limit = 5): Place[] {
  const words = fold(query).split(" ").filter((w) => w.length > 0);
  if (words.length === 0) return [];
  const out: Place[] = [];
  const seen = new Set<string>();
  for (const p of known) {
    const hay = fold(`${p.name} ${p.detail}`);
    if (!words.every((w) => hay.includes(w))) continue;
    const key = fold(p.name);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

/** The next turn the driver must make, and how far it is (for the big arrow on screen). */
export function upcomingTurn(maneuvers: readonly TurnManeuver[], along: number | null): { maneuver: TurnManeuver; distM: number } | null {
  const at = along ?? 0;
  for (const m of maneuvers) {
    if (m.along < at - TURN_PASSED_M || !isAnnounced(m)) continue;
    return { maneuver: m, distM: Math.max(0, m.along - at) };
  }
  return null;
}

/** How many stops of the trip are behind the bus (reached), from where it is along the line. */
export function stopsReached(route: NavRoute, along: number | null): number {
  if (along === null) return 0;
  return route.legEnds.filter((end) => along >= end - NAV_ARRIVED_M).length;
}
