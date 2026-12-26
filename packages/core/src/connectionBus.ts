/**
 * The colleague's bus of a connection, by its trip and never by its line: the
 * sheet names a trip ("65, voyage 10"), the timetable gives that trip's id for
 * the day, and the live feed carries the same id. Taking the nearest bus of the
 * line instead made Ève announce the next 65, a quarter of an hour away, once
 * ours had ended its trip and left the feed (Beaufays Route de Ninane,
 * 2026-12-24). When the trip is not known or not in the feed, there is no live
 * bus at all: the sheet's time is told, never another bus.
 */
import { DEPOT_ROUTES, findCourseTrip } from "./course.ts";
import { stopsAlong } from "./drive.ts";
import type { Connection } from "./duty.ts";
import { haversine, type LatLon } from "./geo.ts";
import { decodePolyline, type LinePackage, type StopTime, type Trip } from "./network.ts";
import { AT_STOP_M, busMotion, type BusMotion, type LiveFeed, type LiveVehicle, type SeenBus } from "./realtime.ts";

/** Lines met at a connection: the depot's own, and those only its colleagues drive. */
export const CONNECTION_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  ...DEPOT_ROUTES,
  "165": "gr:tec:L0165-23090",
  "727": "gr:tec:L0727-23616",
});

/**
 * Voyages TEC cut in two on some days: the sheet's 727 voyage 12 (Verviers
 * 16:40) is numbered 121 as far as Louveigné Tilleul (17:12), then 122. The
 * part that comes to the meeting stop is the one to follow.
 */
const SPLIT_TRIPS: Readonly<Record<string, string>> = Object.freeze({ "727-12": "727-121" });

/** The two buses can stop at two poles of the same place, this far apart at most. */
export const SAME_PLACE_M = 400;
/** Farther than this from its route, the bus is on a diversion (or badly placed). */
const ON_ROUTE_M = 80;
/** A position older than this no longer says where the bus is. */
export const MAX_AGE_S = 300;
/** A bus last seen this close to the end of its trip, then gone from the feed, has ended it. */
const ENDED_WITHIN_M = 1_000;
/** How long the last sight of a bus gone from the feed still counts. */
const LAST_SEEN_S = 15 * 60;

/** The other bus's trip on the service day, and the stop of it where the buses meet. */
export interface PartnerTrip {
  readonly id: string;
  readonly line: readonly LatLon[];
  readonly stops: readonly StopTime[];
  /** Metres along the line of each stop. */
  readonly alongs: readonly number[];
  /** Index of the meeting stop. */
  readonly at: number;
}

function clockSeconds(clock: string): number {
  const [h, m] = clock.split(":");
  return Number(h) * 3600 + Number(m) * 60;
}

/**
 * The timetable trip of the connection on `ymd`, or null when the sheet gives
 * no trip number, when its line is not loaded, or when the trip does not stop
 * where our bus does. A trip that serves the place twice meets us at the pass
 * nearest to the sheet's time.
 */
export function partnerTrip(packages: readonly LinePackage[], c: Connection, ymd: string, where: { lat: number; lon: number }): PartnerTrip | null {
  if (!c.trip) return null;
  const course = `${c.line}-${c.trip}`;
  let match = findCourseTrip(packages, course, ymd, undefined, CONNECTION_ROUTES);
  const split = SPLIT_TRIPS[course];
  if (match.status === "none" && split) match = findCourseTrip(packages, split, ymd, undefined, CONNECTION_ROUTES);
  if (match.status !== "found") return null;
  const { trip, pkg } = match;
  const wanted = clockSeconds(c.time ?? c.at);
  let at = -1;
  let best = Infinity;
  trip.times.forEach((s, i) => {
    const metres = haversine([where.lat, where.lon], [s.stop.lat, s.stop.lon]);
    if (metres > SAME_PLACE_M) return;
    // The minute decides between two passes, the distance between two poles of one pass.
    const score = Math.abs(s.arrival - wanted) + metres / 10;
    if (score < best) {
      best = score;
      at = i;
    }
  });
  return at < 0 ? null : followTrip(pkg, trip, at);
}

/** A trip to follow in the live feed as far as its stop `at`. */
export function followTrip(pkg: LinePackage, trip: Trip, at: number): PartnerTrip | null {
  const shape = pkg.patterns[trip.pattern]?.shape;
  if (shape === undefined || !trip.times[at]) return null;
  const line = decodePolyline(shape);
  return { id: trip.id, line, stops: trip.times, alongs: stopsAlong(line, trip.times), at };
}

/** GTFS "gt:tec:1-L_PA_2026-26_X" and live "gt_tec_1_L_PA_2026_26_X" name the same trip. */
export function tripKey(id: string): string {
  return id.replace(/[^A-Za-z0-9]/g, "_");
}

/** Timetable time (seconds) of the trip at a position along its line. */
function scheduledAt(p: PartnerTrip, along: number): number {
  for (let i = 1; i < p.stops.length; i++) {
    const a = p.alongs[i - 1] ?? 0;
    const b = p.alongs[i] ?? a;
    const from = p.stops[i - 1];
    const to = p.stops[i];
    if (!from || !to || along > b) continue;
    const f = b > a ? Math.max(0, (along - a) / (b - a)) : 1;
    return from.departure + f * (to.arrival - from.departure);
  }
  return p.stops.at(-1)?.arrival ?? 0;
}

/**
 * Metres along the trip's line of a bus seen at `sec`. Where the route passes
 * the same street twice, the pass the timetable puts nearest to that time.
 */
function alongOf(p: PartnerTrip, pos: LatLon, sec: number): number | null {
  const kx = Math.cos((pos[0] * Math.PI) / 180) * 111_320;
  const ky = 110_574;
  let best: number | null = null;
  let bestGap = Infinity;
  /** The closest point of the pass being walked, until the line leaves the street. */
  let pass: { along: number; off: number } | null = null;
  const close = () => {
    if (!pass) return;
    const gap = Math.abs(scheduledAt(p, pass.along) - sec);
    if (gap < bestGap) {
      bestGap = gap;
      best = pass.along;
    }
    pass = null;
  };
  let walked = 0;
  for (let i = 1; i < p.line.length; i++) {
    const a = p.line[i - 1];
    const b = p.line[i];
    if (!a || !b) continue;
    const ax = (a[1] - pos[1]) * kx;
    const ay = (a[0] - pos[0]) * ky;
    const dx = (b[1] - a[1]) * kx;
    const dy = (b[0] - a[0]) * ky;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
    const off = Math.hypot(ax + dx * t, ay + dy * t);
    const seg = haversine(a, b);
    if (off > ON_ROUTE_M) close();
    else if (!pass || off < pass.off) pass = { along: walked + seg * t, off };
    walked += seg;
  }
  close();
  return best;
}

/** Where the connection's own bus is, and when it will be at the meeting stop. */
export interface PartnerBus extends SeenBus {
  /** "arrived": it ended its trip at the stop and left the feed. */
  readonly motion: BusMotion | "arrived";
  /** Expected at the stop, seconds since the service day's midnight: its timetable plus how late it runs. */
  readonly etaSec?: number;
}

/** The live feed as the phone keeps it: the last answer, the one before, and each trip's last position. */
export interface FeedHistory {
  readonly now: LiveFeed;
  readonly before: LiveFeed | null;
  /** By `tripKey`, the last position seen since the connection came near, also of trips gone from the feed. */
  readonly last?: ReadonlyMap<string, LiveVehicle> | undefined;
}

/**
 * The bus driving the connection's trip, or null when the feed does not have
 * it. `nowSec` is `nowMs` in seconds since the service day's midnight.
 */
export function partnerBus(feeds: FeedHistory, p: PartnerTrip, nowMs: number, nowSec: number): PartnerBus | null {
  const key = tripKey(p.id);
  const stop = p.stops[p.at]?.stop;
  const stopAlong = p.alongs[p.at];
  if (!stop || stopAlong === undefined) return null;
  const seen = (v: LiveVehicle): SeenBus => {
    const at = Date.parse(v.recordedAt);
    return {
      vehicle: v,
      metres: haversine([stop.lat, stop.lon], [v.lat, v.lon]),
      ageSec: Number.isFinite(at) ? Math.max(0, Math.round((nowMs - at) / 1000)) : Infinity,
    };
  };
  const locate = (bus: SeenBus): PartnerBus => {
    const sightedSec = nowSec - bus.ageSec;
    const along = alongOf(p, [bus.vehicle.lat, bus.vehicle.lon], sightedSec);
    // Off its route: which way it moves is read from its positions alone.
    if (along === null) return { ...bus, motion: busMotion(bus, stop, feeds.before) };
    const left = stopAlong - along;
    if (Math.abs(left) <= AT_STOP_M) return { ...bus, motion: "at-stop" };
    if (left < 0) return { ...bus, motion: "leaving" };
    const late = sightedSec - scheduledAt(p, along);
    // A bus waiting at its first stop is not early: it leaves at its time.
    const waiting = along <= (p.alongs[0] ?? 0) + AT_STOP_M;
    return { ...bus, motion: "approaching", etaSec: Math.round((p.stops[p.at]?.arrival ?? 0) + (waiting ? Math.max(0, late) : late)) };
  };
  const live = feeds.now.vehicles.find((v) => v.trip !== undefined && tripKey(v.trip) === key);
  if (live) {
    const bus = seen(live);
    if (bus.ageSec <= MAX_AGE_S) return locate(bus);
  }
  // Gone from the feed (or its position is old): what was last seen of it still counts.
  const last = feeds.last?.get(key);
  if (!last) return null;
  const bus = seen(last);
  if (bus.ageSec > LAST_SEEN_S) return null;
  const then = locate(bus);
  // Seen driving on after the stop: it has passed, and nothing changes that.
  if (then.motion === "leaving") return then;
  // A bus that ends its trip here leaves the feed on arriving, or as it drives off empty.
  const endsHere = p.stops.slice(p.at).every((s) => haversine([stop.lat, stop.lon], [s.stop.lat, s.stop.lon]) <= SAME_PLACE_M);
  const due = p.stops[p.at]?.arrival ?? Infinity;
  const there = then.motion === "at-stop" || (then.etaSec !== undefined ? then.etaSec <= nowSec : nowSec - bus.ageSec >= due);
  if (endsHere && there && bus.metres <= ENDED_WITHIN_M) return { ...bus, motion: "arrived" };
  return null;
}
