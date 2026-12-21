/**
 * POST /api/nav, form-encoded body : the free GPS ("aller à une adresse").
 * A body and not a URL: hosts log URLs, and these hold a position or an address.
 *   q=rue+haftay&near=50.51,5.71  → places (Photon, komoot's public server)
 *   from=lat,lon&to=lat,lon[&to=…][&heading=deg][&vehicle=bus] → a route
 *     for the bus through each stop in order (Valhalla, FOSSGIS public server,
 *     bus costing with the vehicle's dimensions)
 *
 * Both servers are free and need no key, under fair-use rules: an identifying
 * User-Agent, at most one request a second, no heavy use, OpenStreetMap
 * credited on screen. So every call goes through here: one gate per server
 * keeps the pace, places are cached, and each phone is rate limited. The
 * phone's address never reaches them, and no query or position is logged.
 */
import {
  NAV_MAX_STOPS,
  cleanPlaceQuery,
  parseVehicle,
  vehicleCosting,
  encodePolyline,
  parseLatLonParam,
  parsePhotonPlaces,
  valhallaToNavRoute,
  NAV_AREA,
  type LatLon,
  type Place,
  type VehicleKind,
} from "@copibus/core";
import { clientAddress, type RateLimiter } from "./rateLimit.ts";
import { readBounded } from "./readBounded.ts";

export const PHOTON_URL = "https://photon.komoot.io/api/";
export const VALHALLA_URL = "https://valhalla1.openstreetmap.de/route";
/** Nine stops and a long search fit well within this. */
const MAX_BODY = 2_000;
export const USER_AGENT = "Copibus/1.0 (+https://copibus.vercel.app)";
/** The servers' rule: one request a second at most. */
export const UPSTREAM_GAP_MS = 1_100;
/** Longer than this in the queue, the phone is told to try again. */
export const MAX_QUEUE_MS = 3_000;
const PLACE_CACHE_MS = 24 * 3600_000;
const PLACE_CACHE_SIZE = 300;

export interface NavDeps {
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly nowMs: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly rateLimit: RateLimiter;
  readonly log: (line: string) => void;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

class Busy extends Error {}

/** An error status from a server. */
class UpstreamStatus extends Error {
  constructor(
    readonly server: string,
    readonly status: number,
  ) {
    super("upstream");
  }
}

/** Spaces the calls to one server at least UPSTREAM_GAP_MS apart, within one warm instance. */
function createGate(deps: NavDeps): () => Promise<void> {
  let nextFree = 0;
  return async () => {
    const now = deps.nowMs();
    const at = Math.max(now, nextFree);
    if (at - now > MAX_QUEUE_MS) throw new Busy();
    nextFree = at + UPSTREAM_GAP_MS;
    if (at > now) await deps.sleep(at - now);
  };
}

function parseHeading(raw: string | null): number | null {
  if (raw === null) return null;
  if (!/^\d{1,3}$/.test(raw)) return null;
  const h = Number(raw);
  return h >= 0 && h < 360 ? h : null;
}

export function createNavHandler(deps: NavDeps): (request: Request) => Promise<Response> {
  const photonGate = createGate(deps);
  const valhallaGate = createGate(deps);
  const places = new Map<string, { at: number; places: Place[] }>();
  const headers = { "user-agent": USER_AGENT, accept: "application/json" };

  async function searchPlaces(q: string, near: LatLon | null): Promise<Place[]> {
    // The bias only needs the area (about 1 km): the exact position is not sent.
    const bias = near ? `${near[0].toFixed(2)},${near[1].toFixed(2)}` : "";
    const key = `${q.toLowerCase()}|${bias}`;
    const hit = places.get(key);
    if (hit && deps.nowMs() - hit.at < PLACE_CACHE_MS) return hit.places;
    const url = new URL(PHOTON_URL);
    url.searchParams.set("q", q);
    url.searchParams.set("limit", "10");
    url.searchParams.set("lang", "fr");
    url.searchParams.set("bbox", `${NAV_AREA.west},${NAV_AREA.south},${NAV_AREA.east},${NAV_AREA.north}`);
    if (near) {
      url.searchParams.set("lat", near[0].toFixed(2));
      url.searchParams.set("lon", near[1].toFixed(2));
    }
    await photonGate();
    const res = await deps.fetch(url.toString(), { headers, redirect: "error", signal: AbortSignal.timeout(6_000) });
    if (!res.ok) throw new UpstreamStatus("photon", res.status);
    const found = parsePhotonPlaces(await res.json());
    if (places.size >= PLACE_CACHE_SIZE) places.delete(places.keys().next().value ?? "");
    places.set(key, { at: deps.nowMs(), places: found });
    return found;
  }

  async function route(from: LatLon, stops: readonly LatLon[], heading: number | null, vehicle: VehicleKind): Promise<Response> {
    const body = {
      locations: [
        { lat: from[0], lon: from[1], ...(heading !== null ? { heading, heading_tolerance: 60 } : {}) },
        ...stops.map((s) => ({ lat: s[0], lon: s[1] })),
      ],
      ...vehicleCosting(vehicle),
      language: "fr-FR",
      directions_options: { units: "kilometers" },
    };
    await valhallaGate();
    const res = await deps.fetch(VALHALLA_URL, {
      method: "POST",
      redirect: "error",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(9_000),
    });
    // Valhalla answers 400 when no road joins the two points (error 442 and its kin).
    if (res.status === 400) return json(404, { error: "no-route" });
    if (!res.ok) throw new UpstreamStatus("valhalla", res.status);
    const r = valhallaToNavRoute(await res.json());
    if (!r) return json(404, { error: "no-route" });
    return json(200, {
      route: { polyline: encodePolyline(r.line, 6), maneuvers: r.maneuvers, lengthM: r.lengthM, durationS: r.durationS, legEnds: r.legEnds },
      source: "© OpenStreetMap contributors, Valhalla (FOSSGIS)",
    });
  }

  return async (request) => {
    if (request.method !== "POST") return json(405, { error: "method" }, { allow: "POST" });

    // Count every POST, valid or not, so bad requests are not free.
    const wait = deps.rateLimit(clientAddress(request.headers), deps.nowMs());
    if (wait > 0) return json(429, { error: "rate" }, { "retry-after": String(wait) });
    // Only the app itself may call: a cross-site "simple" request skips CORS preflight.
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return json(403, { error: "forbidden" });

    let body: string | null;
    try {
      body = await readBounded(request, MAX_BODY);
    } catch {
      return json(400, { error: "body" });
    }
    if (body === null) return json(413, { error: "size" });
    const p = new URLSearchParams(body);
    const isSearch = p.has("q");
    const isRoute = p.has("from") || p.has("to");
    if (isSearch === isRoute) return json(400, { error: "query" });
    let task: () => Promise<Response>;
    if (isSearch) {
      const q = cleanPlaceQuery(p.get("q"));
      const near = p.has("near") ? parseLatLonParam(p.get("near")) : null;
      if (!q || (p.has("near") && !near)) return json(400, { error: "query" });
      task = async () =>
        json(200, { places: await searchPlaces(q, near), source: "© OpenStreetMap contributors, Photon (komoot)" });
    } else {
      const from = parseLatLonParam(p.get("from"));
      const raw = p.getAll("to");
      const stops = raw.map(parseLatLonParam).filter((s): s is LatLon => s !== null);
      const heading = p.has("heading") ? parseHeading(p.get("heading")) : null;
      const vehicle = parseVehicle(p.get("vehicle"));
      if (!from || raw.length === 0 || raw.length > NAV_MAX_STOPS || stops.length !== raw.length || vehicle === null || (p.has("heading") && heading === null)) {
        return json(400, { error: "query" });
      }
      task = () => route(from, stops, heading, vehicle);
    }
    try {
      return await task();
    } catch (e) {
      if (e instanceof Busy) return json(503, { error: "busy" }, { "retry-after": "3" });
      // A status or an error name, never a message: a parse error quotes the answer, which can echo the search.
      deps.log(e instanceof UpstreamStatus ? `nav: ${e.server} status ${e.status}` : `nav: ${e instanceof Error ? e.name : "error"}`);
      return json(502, { error: "upstream" });
    }
  };
}
