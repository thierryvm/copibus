/**
 * The posted speed limit where the bus is, and the driver's own corrections.
 *
 * Limits come from OpenStreetMap (tools/vitesses/build.py) as stretches along
 * each course. A limit the map does not know stays unknown: it is never
 * guessed. They are a help only: the sign on the road is always right.
 */
import { bearing, haversine, type LatLon } from "./geo.ts";
import type { Road } from "./road.ts";

/** A stretch runs until the next one starts. */
export interface SpeedStretch {
  /** Metres along the line the app follows. */
  readonly from: number;
  /** Posted limit in km/h, null when the map does not know it. */
  readonly kmh: number | null;
  /** Motorway, or a road of four lanes or more: a bus may do 90 there. */
  readonly wide: boolean;
}

/**
 * Belgian highway code, article 11: buses and coaches are held to 75 km/h
 * outside built-up areas, except on motorways (11.2.1°) and roads of four
 * lanes or more (11.2.2° a), where a bus may do 90. From 1 June 2027 the new
 * regional codes bring 75 down to 70: to change then (ADR 0020).
 */
export const BUS_MAX_KMH = 75;
export const BUS_MAX_WIDE_KMH = 90;

/** What a bus may do where this limit is posted. */
export function busLimit(posted: number, wide: boolean): number {
  return Math.min(posted, wide ? BUS_MAX_WIDE_KMH : BUS_MAX_KMH);
}

/** Rows [from, posted or 0, wide 0/1] of speeds.json; null when they do not read. */
export function parseSpeedRows(raw: unknown): SpeedStretch[] | null {
  if (!Array.isArray(raw)) return null;
  const out: SpeedStretch[] = [];
  let last = -1;
  for (const row of raw as unknown[]) {
    if (!Array.isArray(row)) return null;
    const [from, kmh, wide] = row as unknown[];
    if (typeof from !== "number" || typeof kmh !== "number" || !Number.isFinite(from) || from <= last || kmh < 0 || kmh > 120) return null;
    out.push({ from, kmh: kmh === 0 ? null : kmh, wide: wide === 1 });
    last = from;
  }
  return out;
}

function stretchIndex(stretches: readonly SpeedStretch[], along: number): number {
  let i = -1;
  while (i + 1 < stretches.length && (stretches[i + 1]?.from ?? Infinity) <= along) i++;
  return i;
}

/** The limits a driver can choose when he corrects one. */
export const SPEED_CHOICES: readonly number[] = [20, 30, 50, 60, 70, 80, 90, 120];

/** A stretch the driver said is wrong, in one driving direction. */
export interface SpeedFix {
  readonly id: string;
  /** The road from where he said it, in driving order. */
  readonly path: readonly LatLon[];
  /** The posted limit he chose; null while he has not chosen yet. */
  readonly kmh: number | null;
  /** Epoch ms: the latest word wins. */
  readonly at: number;
}

/** Part of a course covered by a correction. */
export interface FixCover {
  readonly from: number;
  readonly to: number;
  readonly fix: SpeedFix;
}

export interface PostedLimit {
  readonly kmh: number | null;
  readonly wide: boolean;
  readonly fix: SpeedFix | null;
}

/** The driver taps a little after the sign: his correction starts this far back. */
const TAP_LAG_M = 80;
/** A correction never runs farther than this without him. */
const FIX_MAX_M = 5_000;
const PATH_STEP_M = 40;
const COVER_STEP_M = 20;
const COVER_OFF_M = 18;
const COVER_TURN_DEG = 45;
/** A correction met for less than this is a crossing, not the same road. */
const COVER_MIN_M = 50;

function pointAt(road: Road, m: number): LatLon | null {
  const { pts, along } = road;
  for (let i = 1; i < pts.length; i++) {
    const b = along[i] ?? 0;
    if (b < m && i < pts.length - 1) continue;
    const a = along[i - 1] ?? 0;
    const f = b > a ? Math.min(1, Math.max(0, (m - a) / (b - a))) : 0;
    const p = pts[i - 1] as LatLon;
    const q = pts[i] as LatLon;
    return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
  }
  return null;
}

/** The limit in force at a place of the course, the driver's corrections first. */
export function postedLimitAt(stretches: readonly SpeedStretch[], covers: readonly FixCover[], along: number): PostedLimit {
  const base = stretches[stretchIndex(stretches, along)];
  let fix: SpeedFix | null = null;
  for (const c of covers) if (along >= c.from && along <= c.to && (!fix || c.fix.at > fix.at)) fix = c.fix;
  return { kmh: fix ? fix.kmh : (base?.kmh ?? null), wide: base?.wide ?? false, fix };
}

/**
 * The road a correction made here is about: from a little behind the bus to
 * the next change of limit, the way a sign works.
 */
export function fixPath(road: Road, stretches: readonly SpeedStretch[], covers: readonly FixCover[], along: number): LatLon[] {
  const i = stretchIndex(stretches, along);
  const end = road.along[road.along.length - 1] ?? 0;
  // The start or the end of another correction is a change of limit too.
  const edges = covers.flatMap((c) => [c.from, c.to]);
  const from = Math.max(0, along - TAP_LAG_M, stretches[i]?.from ?? 0, ...edges.filter((e) => e <= along));
  const to = Math.min(end, from + FIX_MAX_M, stretches[i + 1]?.from ?? Infinity, ...edges.filter((e) => e > along));
  const out: LatLon[] = [];
  for (let m = from; m < to; m += PATH_STEP_M) {
    const p = pointAt(road, m);
    if (p) out.push(p);
  }
  const last = pointAt(road, to);
  if (last) out.push(last);
  return out;
}

/** Is this point on the path, driving the same way? */
function onPath(p: LatLon, heading: number, path: readonly LatLon[]): boolean {
  const kx = Math.cos((p[0] * Math.PI) / 180) * 111_320;
  const ky = 110_574;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1] as LatLon;
    const b = path[i] as LatLon;
    const ax = (a[1] - p[1]) * kx;
    const ay = (a[0] - p[0]) * ky;
    const dx = (b[1] - a[1]) * kx;
    const dy = (b[0] - a[0]) * ky;
    const len2 = dx * dx + dy * dy;
    if (len2 === 0) continue;
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
    if (Math.hypot(ax + dx * t, ay + dy * t) > COVER_OFF_M) continue;
    if (Math.abs(((bearing(a, b) - heading + 540) % 360) - 180) <= COVER_TURN_DEG) return true;
  }
  return false;
}

/** Where the driver's corrections apply on a course: any course on the same road, same direction. */
export function fixCovers(road: Road, fixes: readonly SpeedFix[]): FixCover[] {
  if (fixes.length === 0 || road.pts.length < 2) return [];
  const end = road.along[road.along.length - 1] ?? 0;
  const samples: { m: number; p: LatLon; heading: number }[] = [];
  let k = 1;
  for (let m = 0; m <= end; m += COVER_STEP_M) {
    while (k < road.pts.length - 1 && (road.along[k] ?? 0) < m) k++;
    const p = road.pts[k - 1] as LatLon;
    const q = road.pts[k] as LatLon;
    const a = road.along[k - 1] ?? 0;
    const span = (road.along[k] ?? a) - a;
    const f = span > 0 ? Math.min(1, Math.max(0, (m - a) / span)) : 0;
    samples.push({ m, p: [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f], heading: bearing(p, q) });
  }
  const out: FixCover[] = [];
  for (const fix of fixes) {
    const lats = fix.path.map((p) => p[0]);
    const lons = fix.path.map((p) => p[1]);
    const box = [Math.min(...lats) - 0.0003, Math.max(...lats) + 0.0003, Math.min(...lons) - 0.0004, Math.max(...lons) + 0.0004] as const;
    let from: number | null = null;
    let to = 0;
    const close = () => {
      if (from !== null && to - from >= Math.min(COVER_MIN_M, pathLength(fix.path) / 2)) out.push({ from, to, fix });
      from = null;
    };
    for (const s of samples) {
      const near = s.p[0] >= box[0] && s.p[0] <= box[1] && s.p[1] >= box[2] && s.p[1] <= box[3] && onPath(s.p, s.heading, fix.path);
      if (near) {
        from ??= s.m;
        to = s.m;
      } else if (from !== null && s.m - to > 2 * COVER_STEP_M) close();
    }
    close();
  }
  return out;
}

function pathLength(path: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < path.length; i++) total += haversine(path[i - 1] as LatLon, path[i] as LatLon);
  return total;
}

/** A line with its own distances, for a course that has no matched road. */
export function lineAsRoad(line: readonly LatLon[]): Road {
  const along: number[] = [];
  let total = 0;
  line.forEach((p, i) => {
    if (i > 0) total += haversine(line[i - 1] as LatLon, p);
    along.push(total);
  });
  return { pts: line, along };
}
