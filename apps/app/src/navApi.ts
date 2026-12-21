/**
 * Free GPS on the phone: places and bus routes from /api/nav, places the app
 * already knows (the depots, the TEC stops of the depot's lines), and the last
 * destinations, kept on this phone only.
 */
import {
  BANNEUX_DEPOT,
  DEFAULT_VEHICLE,
  SPRIMONT_DEPOT,
  decodePolyline,
  depotLabel,
  displayStopName,
  latLonParam,
  parsePhotonPlaces,
  type LatLon,
  type LinePackage,
  type NavRoute,
  type Place,
  type TurnManeuver,
  type VehicleKind,
  parseVehicle,
} from "@copibus/core";

export const RECENT_KEY = "copibus.gps.recent";
const RECENT_MAX = 6;

export type NavError = "offline" | "rate" | "busy" | "no-route" | "failed";

export class NavFetchError extends Error {
  constructor(readonly kind: NavError) {
    super(kind);
  }
}

/** What the driver reads when a search or a route fails. */
export function navErrorText(kind: NavError): string {
  switch (kind) {
    case "offline":
      return "Pas de réseau : la recherche d'adresse et le calcul d'itinéraire en ont besoin.";
    case "rate":
    case "busy":
      return "Le service est très demandé. Réessaie dans quelques secondes.";
    case "no-route":
      return "Aucun itinéraire praticable en bus trouvé jusque-là.";
    default:
      return "Le calcul n'a pas abouti. Réessaie dans un instant.";
  }
}

/** Sent in the body, never in the URL: a host logs URLs, and this holds a position or an address. */
async function askNav(params: URLSearchParams): Promise<unknown> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new NavFetchError("offline");
  let res: Response;
  try {
    res = await fetch("/api/nav", { method: "POST", body: params, headers: { accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new NavFetchError("offline");
  }
  if (res.status === 429) throw new NavFetchError("rate");
  if (res.status === 503) throw new NavFetchError("busy");
  if (res.status === 404) throw new NavFetchError("no-route");
  if (!res.ok) throw new NavFetchError("failed");
  return res.json();
}

export async function searchPlaces(query: string, near: LatLon | null): Promise<Place[]> {
  const p = new URLSearchParams({ q: query });
  // About 1 km: enough to favour nearby places. The exact position stays on the phone.
  if (near) p.set("near", `${near[0].toFixed(2)},${near[1].toFixed(2)}`);
  const body = (await askNav(p)) as { places?: unknown };
  // The server already checked them; re-checked here, the same way, before display.
  return parsePhotonPlaces({ features: (Array.isArray(body.places) ? body.places : []).map(toFeature) });
}

function toFeature(p: unknown): unknown {
  const o = (p ?? {}) as Record<string, unknown>;
  return { geometry: { coordinates: [o.lon, o.lat] }, properties: { name: o.name, city: o.detail } };
}

/** Turns from the server, kept only when well formed. */
export function parseNavTurns(raw: unknown): TurnManeuver[] {
  if (!Array.isArray(raw)) return [];
  const out: TurnManeuver[] = [];
  for (const item of raw as unknown[]) {
    const m = (item ?? {}) as Record<string, unknown>;
    if (typeof m.type !== "number" || typeof m.along !== "number" || !Number.isFinite(m.along)) continue;
    const street = typeof m.street === "string" ? m.street.slice(0, 80) : null;
    out.push({ type: m.type, along: m.along, street, ...(typeof m.exit === "number" ? { exit: m.exit } : {}) });
  }
  return out.sort((a, b) => a.along - b.along);
}

/** A route from `from` through every stop in order, for the chosen vehicle. */
export async function fetchRoute(from: LatLon, stops: readonly LatLon[], heading: number | null, vehicle: VehicleKind = readVehicle()): Promise<NavRoute> {
  const p = new URLSearchParams({ from: latLonParam(from), vehicle });
  for (const s of stops) p.append("to", latLonParam(s));
  if (heading !== null) p.set("heading", String(Math.round(heading) % 360));
  const body = (await askNav(p)) as { route?: Record<string, unknown> };
  const r = body.route;
  if (!r || typeof r.polyline !== "string" || typeof r.lengthM !== "number" || typeof r.durationS !== "number") throw new NavFetchError("failed");
  let line: LatLon[];
  try {
    line = decodePolyline(r.polyline, 6);
  } catch {
    throw new NavFetchError("failed");
  }
  if (line.length < 2) throw new NavFetchError("no-route");
  const legEnds = Array.isArray(r.legEnds) ? r.legEnds.filter((v): v is number => typeof v === "number" && Number.isFinite(v)) : [];
  return { line, maneuvers: parseNavTurns(r.maneuvers), lengthM: r.lengthM, durationS: r.durationS, legEnds: legEnds.length === stops.length ? legEnds : [r.lengthM] };
}

/** The depots and every TEC stop of the depot's lines, once per name: found without network. */
export function knownPlaces(packages: readonly LinePackage[]): Place[] {
  const out: Place[] = [BANNEUX_DEPOT, SPRIMONT_DEPOT].map((d) => ({ name: depotLabel(d), detail: "Dépôt", lat: d.lat, lon: d.lon }));
  const seen = new Set(out.map((p) => p.name));
  for (const pkg of packages) {
    for (const s of pkg.stops) {
      const name = displayStopName(s.name);
      if (seen.has(name)) continue;
      seen.add(name);
      out.push({ name, detail: "Arrêt TEC", lat: s.lat, lon: s.lon });
    }
  }
  return out;
}

function isPlace(v: unknown): v is Place {
  const p = v as Place | null;
  return !!p && typeof p.name === "string" && typeof p.detail === "string" && Number.isFinite(p.lat) && Number.isFinite(p.lon);
}

export function readRecent(): Place[] {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isPlace).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberPlace(place: Place): void {
  const list = [place, ...readRecent().filter((p) => p.name !== place.name || p.detail !== place.detail)].slice(0, RECENT_MAX);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // Not critical: the destination is simply not offered again.
  }
}

export function forgetRecent(): void {
  try {
    window.localStorage.removeItem(RECENT_KEY);
  } catch {
    // Nothing to do.
  }
}

export const VEHICLE_KEY = "copibus.vehicle";

/** The vehicle routes are computed for (Moi, later: bus or coach); the depot's bus by default. */
export function readVehicle(): VehicleKind {
  try {
    return parseVehicle(window.localStorage.getItem(VEHICLE_KEY)) ?? DEFAULT_VEHICLE;
  } catch {
    return DEFAULT_VEHICLE;
  }
}
