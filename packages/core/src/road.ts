/**
 * The road a course drives, as drawn on the map.
 *
 * TEC shapes are coarse in places: a few points per street, a corner cut
 * across a field. Valhalla's map matching (trace_route) gives the same course
 * on the real streets. The map draws that matched road; the GTFS shape stays
 * the reference for everything else (where the bus is, the stops, the turns).
 *
 * Each road point carries its distance along the GTFS shape, so the map can
 * cut the road where the bus is with the very same numbers as before. Where
 * the matched road strays from the GTFS shape (a wrong street, a detour the
 * map data forces), the GTFS shape is drawn instead: the TEC data wins
 * (ADR 0007).
 */
import { bearing, haversine, type LatLon } from "./geo.ts";
import { projectOnLine } from "./drive.ts";
import type { RouteParts } from "./routeStretch.ts";

/** Matched road points with their distance along the GTFS shape (metres, never decreasing). */
export interface Road {
  readonly pts: readonly LatLon[];
  readonly along: readonly number[];
}

/** A matched point farther than this from the GTFS shape is not drawn; the GTFS shape fills in. */
export const ROAD_MAX_OFF_M = 25;
/** A matched point may sit this far behind the previous one (GPS-like jitter at a corner). */
const BACK_TOLERANCE_M = 2;
/** Two kept points whose GTFS distance grows much faster than the road between them skipped part of the course. */
const SKIP_SLACK_M = 40;

function lineLength(line: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += haversine(line[i - 1] as LatLon, line[i] as LatLon);
  return total;
}

/** GTFS vertices strictly between two distances along the shape, with their distance. */
function gtfsBetween(gtfs: readonly LatLon[], cumul: readonly number[], from: number, to: number): { p: LatLon; along: number }[] {
  const out: { p: LatLon; along: number }[] = [];
  for (let i = 0; i < gtfs.length; i++) {
    const a = cumul[i] ?? 0;
    const p = gtfs[i];
    if (p && a > from && a < to) out.push({ p, along: a });
  }
  return out;
}

/**
 * Lays the matched road on the GTFS shape: every matched point gets its
 * distance along the shape, found the way the app follows a GPS position
 * (moving forward, in the driving direction). Points off the shape, or going
 * backwards, are dropped, and the GTFS shape fills every gap they leave, so
 * the drawn road always covers the whole course.
 */
export function blendRoad(gtfs: readonly LatLon[], matched: readonly LatLon[], maxOffM = ROAD_MAX_OFF_M): Road {
  const cumul: number[] = [0];
  for (let i = 1; i < gtfs.length; i++) cumul.push((cumul[i - 1] ?? 0) + haversine(gtfs[i - 1] as LatLon, gtfs[i] as LatLon));
  const total = cumul[cumul.length - 1] ?? 0;
  const kept: { p: LatLon; along: number; strayBefore: boolean }[] = [];
  let last = 0;
  let stray = false;
  for (let i = 0; i < matched.length; i++) {
    const p = matched[i] as LatLon;
    const next = matched[i + 1];
    const prev = matched[i - 1];
    const heading = next && haversine(p, next) > 1 ? bearing(p, next) : prev && haversine(prev, p) > 1 ? bearing(prev, p) : null;
    const proj = projectOnLine(gtfs, p, last, heading === null ? {} : { heading });
    if (!proj || proj.off > maxOffM || proj.along < last - BACK_TOLERANCE_M) {
      stray = true;
      continue;
    }
    const along = Math.max(last, proj.along);
    kept.push({ p, along, strayBefore: stray });
    last = along;
    stray = false;
  }
  const pts: LatLon[] = [];
  const along: number[] = [];
  const push = (p: LatLon, a: number) => {
    pts.push(p);
    along.push(Math.round(a * 10) / 10);
  };
  if (kept.length === 0) {
    gtfs.forEach((p, i) => push(p, cumul[i] ?? 0));
    return { pts, along };
  }
  const first = kept[0];
  if (first && first.along > 1) {
    const start = gtfs[0];
    if (start) push(start, 0);
    for (const g of gtfsBetween(gtfs, cumul, 0, first.along)) push(g.p, g.along);
  }
  for (let k = 0; k < kept.length; k++) {
    const cur = kept[k];
    if (!cur) continue;
    const prev = kept[k - 1];
    if (prev) {
      const jump = cur.along - prev.along;
      if (cur.strayBefore || jump > haversine(prev.p, cur.p) + SKIP_SLACK_M) {
        for (const g of gtfsBetween(gtfs, cumul, prev.along, cur.along)) push(g.p, g.along);
      }
    }
    push(cur.p, cur.along);
  }
  const end = kept[kept.length - 1];
  if (end && total - end.along > 1) {
    for (const g of gtfsBetween(gtfs, cumul, end.along, total)) push(g.p, g.along);
    const stop = gtfs[gtfs.length - 1];
    if (stop) push(stop, total);
  }
  return { pts, along };
}

/** The road point at a distance along the GTFS shape, interpolated between road points. */
function cutPoint(road: Road, i: number, m: number): LatLon {
  const a = road.pts[i - 1] as LatLon;
  const b = road.pts[i] as LatLon;
  const aa = road.along[i - 1] ?? 0;
  const ba = road.along[i] ?? aa;
  const f = ba > aa ? (m - aa) / (ba - aa) : 0;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
}

/** Splits the road at a distance along the GTFS shape. */
function splitAt(road: Road, m: number | null): { before: Road; after: Road } {
  const n = road.pts.length;
  if (m === null || m <= (road.along[0] ?? 0) || n < 2) return { before: { pts: [], along: [] }, after: road };
  for (let i = 1; i < n; i++) {
    if ((road.along[i] ?? 0) >= m) {
      const p = cutPoint(road, i, m);
      return {
        before: { pts: [...road.pts.slice(0, i), p], along: [...road.along.slice(0, i), m] },
        after: { pts: [p, ...road.pts.slice(i)], along: [m, ...road.along.slice(i)] },
      };
    }
  }
  return { before: road, after: { pts: [], along: [] } };
}

/**
 * The same cut as `splitRoute`, on the drawn road: driven part, next stretch
 * up to `endM`, and what comes after. Both distances are along the GTFS shape.
 */
export function splitRoad(road: Road, fromM: number | null, endM: number | null): RouteParts {
  const { before, after } = splitAt(road, fromM);
  const done = [...before.pts];
  if (endM === null) return { done, next: [...after.pts], later: [] };
  const rest = splitAt(after, endM);
  if (rest.after.pts.length < 2) return { done, next: [...after.pts], later: [] };
  return { done, next: [...rest.before.pts], later: [...rest.after.pts] };
}

/** Road file entry: the points as a precision-6 polyline, distances as rounded metre steps. */
export interface RoadFile {
  readonly polyline: string;
  readonly steps: readonly number[];
}

/** Metre steps between consecutive distances, so the file stays small. */
export function roadSteps(along: readonly number[]): number[] {
  const out: number[] = [];
  let prev = 0;
  for (const a of along) {
    const r = Math.round(a);
    out.push(r - prev);
    prev = r;
  }
  return out;
}

/** Back from metre steps to distances along the shape; null when the lengths do not match. */
export function roadFromFile(pts: readonly LatLon[], steps: readonly unknown[]): Road | null {
  if (pts.length < 2 || pts.length !== steps.length) return null;
  const along: number[] = [];
  let total = 0;
  for (const s of steps) {
    if (typeof s !== "number" || !Number.isFinite(s) || s < 0) return null;
    total += s;
    along.push(total);
  }
  return { pts, along };
}

/** Length of the road as drawn, for checks. */
export function roadLength(road: Road): number {
  return lineLength(road.pts);
}

/** Encodes points as a Google polyline (the format `decodePolyline` reads). */
export function encodePolyline(pts: readonly LatLon[], precision = 6): string {
  const factor = 10 ** precision;
  let out = "";
  let lastLat = 0;
  let lastLon = 0;
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    out += String.fromCharCode(n + 63);
  };
  for (const [lat, lon] of pts) {
    const la = Math.round(lat * factor);
    const lo = Math.round(lon * factor);
    put(la - lastLat);
    put(lo - lastLon);
    lastLat = la;
    lastLon = lo;
  }
  return out;
}

/** Distance (metres) from p to the segment a-b, on a local flat projection. */
function segmentOff(p: LatLon, a: LatLon, b: LatLon): number {
  const kx = Math.cos((p[0] * Math.PI) / 180) * 111_320;
  const ky = 110_574;
  const ax = (a[1] - p[1]) * kx;
  const ay = (a[0] - p[0]) * ky;
  const dx = (b[1] - a[1]) * kx;
  const dy = (b[0] - a[0]) * ky;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
  return Math.hypot(ax + dx * t, ay + dy * t);
}

/**
 * Drops road points that a straight line between their neighbours draws
 * within `tolM` (Douglas-Peucker), keeping each kept point's distance: the
 * file stays small and the drawing does not move by more than `tolM`.
 */
export function simplifyRoad(road: Road, tolM = 1.5): Road {
  const n = road.pts.length;
  if (n < 3) return road;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [i, j] = stack.pop() as [number, number];
    const a = road.pts[i] as LatLon;
    const b = road.pts[j] as LatLon;
    let worst = -1;
    let worstOff = tolM;
    for (let k = i + 1; k < j; k++) {
      const off = segmentOff(road.pts[k] as LatLon, a, b);
      if (off > worstOff) {
        worst = k;
        worstOff = off;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([i, worst], [worst, j]);
    }
  }
  const pts: LatLon[] = [];
  const along: number[] = [];
  for (let k = 0; k < n; k++) {
    if (!keep[k]) continue;
    pts.push(road.pts[k] as LatLon);
    along.push(road.along[k] ?? 0);
  }
  return { pts, along };
}
