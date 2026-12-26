/** The other buses shown on the driving map, from the live feed. */
import { CONNECTION_ROUTES, tripKey } from "./connectionBus.ts";
import { routeLineCode } from "./course.ts";
import { bearing, haversine, type LatLon } from "./geo.ts";
import type { LiveFeed } from "./realtime.ts";

/** Lines whose buses are shown: the depot's own, and those met at a connection. */
export const LIVE_MAP_LINES: readonly string[] = Object.keys(CONNECTION_ROUTES);

/** Stable codes of those routes: Wallonia has four "65", only ours is on the map. */
const CODES: ReadonlySet<string> = new Set(Object.values(CONNECTION_ROUTES).map((r) => tripKey(routeLineCode(r))));

/** A position older than this is not shown: the bus is somewhere else by now. */
export const MAP_BUS_MAX_AGE_S = 120;

export interface MapBus {
  readonly line: string;
  readonly lat: number;
  readonly lon: number;
  /** Where it heads (degrees), when the feed says so. */
  readonly bearing?: number;
}

/** `hidden`: trips not to draw (`tripKey`): the driver's own, and the connections, drawn apart. */
export function mapBuses(feed: LiveFeed | null, hidden: ReadonlySet<string>, nowMs: number): MapBus[] {
  return (feed?.vehicles ?? []).flatMap((v) => {
    const age = (nowMs - Date.parse(v.recordedAt)) / 1000;
    if (!(age <= MAP_BUS_MAX_AGE_S) || !CODES.has(tripKey(v.route).replace(/_[0-9]+$/, ""))) return [];
    if (v.trip !== undefined && hidden.has(tripKey(v.trip))) return [];
    return [{ line: v.line, lat: v.lat, lon: v.lon, ...(v.bearing !== undefined ? { bearing: v.bearing } : {}) }];
  });
}

export interface BusWay {
  /** Degrees to turn an arrow that points up when the bus is straight ahead. */
  readonly turn: number;
  readonly side: "devant" | "à droite" | "derrière" | "à gauche";
  /** Straight-line distance. */
  readonly metres: number;
}

/** Where another bus is as seen by a driver heading `heading`: ahead or behind, and how far. */
export function busWay(from: LatLon, heading: number, to: LatLon): BusWay {
  const turn = (bearing(from, to) - heading + 720) % 360;
  const side = turn < 60 || turn > 300 ? "devant" : turn < 120 ? "à droite" : turn <= 240 ? "derrière" : "à gauche";
  return { turn, side, metres: haversine(from, to) };
}
