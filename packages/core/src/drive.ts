/**
 * Driving mode logic: turns the day's legs into a sequence of steps (courses,
 * transfers between them, end of service), picks the step that matches the
 * clock, and follows the bus along the current leg's shape to name the next
 * stop. Pure functions, no browser APIs, so the app stays a thin layer.
 */
import { haversine, type DayLeg, type LatLon } from "./geo.ts";
import type { StopTime } from "./network.ts";

/** Two stops closer than this are the same place: a pause, not an empty run. */
export const SAME_PLACE_M = 400;
/** A stop counts as passed once the bus is this far beyond it along the line. */
export const PASSED_STOP_M = 15;
/** Further than this from the line, the bus is off its route. */
export const OFF_ROUTE_M = 150;

export type DriveStep<L extends DayLeg = DayLeg> =
  | { readonly kind: "course"; readonly leg: L; readonly start: number; readonly end: number }
  | {
      readonly kind: "transfer";
      readonly from: StopTime;
      readonly to: StopTime;
      readonly start: number;
      readonly end: number;
      /** True when the next course starts elsewhere: drive empty, no passengers. */
      readonly empty: boolean;
    }
  | { readonly kind: "end"; readonly at: StopTime | null; readonly start: number };

const where = (t: StopTime): LatLon => [t.stop.lat, t.stop.lon];

/** Courses in order, a transfer between each pair, and the end of service. */
export function driveSteps<L extends DayLeg>(legs: readonly L[]): DriveStep<L>[] {
  const steps: DriveStep<L>[] = [];
  const usable = legs.filter((l) => l.stops.length > 0);
  let lastStop: StopTime | null = null;
  for (let i = 0; i < usable.length; i++) {
    const leg = usable[i];
    const first = leg?.stops[0];
    const last = leg?.stops[leg.stops.length - 1];
    if (!leg || !first || !last) continue;
    steps.push({ kind: "course", leg, start: first.departure, end: last.arrival });
    lastStop = last;
    const next = usable[i + 1]?.stops[0];
    if (next) {
      steps.push({
        kind: "transfer",
        from: last,
        to: next,
        start: last.arrival,
        end: next.departure,
        empty: haversine(where(last), where(next)) > SAME_PLACE_M,
      });
    }
  }
  steps.push({ kind: "end", at: lastStop, start: lastStop ? lastStop.arrival : 0 });
  return steps;
}

/**
 * Index of the step the clock points at: the first one not yet over. Before
 * the first course it is that course; after the last one, the end.
 */
export function stepAt<L extends DayLeg>(steps: readonly DriveStep<L>[], nowSec: number): number {
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (!s || s.kind === "end") return i;
    if (nowSec < s.end) return i;
  }
  return Math.max(0, steps.length - 1);
}

export interface LineProjection {
  /** Metres along the line to the closest point. */
  readonly along: number;
  /** Metres from the point to the line. */
  readonly off: number;
}

/**
 * Closest point of the polyline to `point`. A line can pass the same street
 * twice (loops, out and back): `hintAlong`, the last known position, keeps the
 * match close to it so the bus does not jump to the other pass.
 */
export function projectOnLine(line: readonly LatLon[], point: LatLon, hintAlong?: number): LineProjection | null {
  const first = line[0];
  if (!first) return null;
  const kx = Math.cos((point[0] * Math.PI) / 180) * 111_320;
  const ky = 110_574;
  const xy = (p: LatLon): [number, number] => [(p[1] - point[1]) * kx, (p[0] - point[0]) * ky];
  if (line.length === 1) {
    const [x, y] = xy(first);
    return { along: 0, off: Math.hypot(x, y) };
  }
  let best: LineProjection | null = null;
  let bestScore = Infinity;
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (!a || !b) continue;
    const seg = haversine(a, b);
    const [ax, ay] = xy(a);
    const [bx, by] = xy(b);
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
    const along = walked + seg * t;
    const off = Math.hypot(ax + dx * t, ay + dy * t);
    let penalty = 0;
    if (hintAlong !== undefined) {
      if (along < hintAlong - 50) penalty = hintAlong - 50 - along;
      else if (along > hintAlong + 2000) penalty = along - hintAlong - 2000;
    }
    if (off + penalty < bestScore) {
      bestScore = off + penalty;
      best = { along, off };
    }
    walked += seg;
  }
  return best;
}

/** Each stop's position along the line, in order (each searched after the previous one). */
export function stopsAlong(line: readonly LatLon[], stops: readonly StopTime[]): number[] {
  const out: number[] = [];
  let hint: number | undefined;
  for (const s of stops) {
    const p = projectOnLine(line, where(s), hint);
    const along = p ? p.along : (hint ?? 0);
    out.push(along);
    hint = along;
  }
  return out;
}

/**
 * Index of the next stop. With a position along the line: the first stop not
 * yet passed. Without one: the first stop whose departure is not yet past.
 * Null once the last stop is behind.
 */
export function nextStopIndex(
  stops: readonly StopTime[],
  alongs: readonly number[],
  position: number | null,
  nowSec: number,
): number | null {
  if (position !== null) {
    const i = alongs.findIndex((a) => position < a + PASSED_STOP_M);
    return i < 0 ? null : i;
  }
  const i = stops.findIndex((s) => s.departure >= nowSec);
  return i < 0 ? null : i;
}

/** Total length of a polyline in metres. */
export function lineLength(line: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (a && b) total += haversine(a, b);
  }
  return total;
}

/**
 * Cuts a polyline at `distM` metres along it: the part already driven and the
 * part still ahead, sharing the cut point so the map draws them end to end.
 * A null position leaves the whole line ahead.
 */
export function splitLine(line: readonly LatLon[], distM: number | null): { done: LatLon[]; ahead: LatLon[] } {
  if (distM === null || distM <= 0 || line.length < 2) return { done: [], ahead: [...line] };
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (!a || !b) continue;
    const seg = haversine(a, b);
    if (walked + seg >= distM && seg > 0) {
      const f = (distM - walked) / seg;
      const cut: LatLon = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      return { done: [...line.slice(0, i), cut], ahead: [cut, ...line.slice(i)] };
    }
    walked += seg;
  }
  return { done: [...line], ahead: [] };
}

/** A stop is announced about this long before the bus reaches it. */
export const APPROACH_SECONDS = 30;
/** Bounds of the approach distance: close enough in town, early enough on a fast road. */
export const APPROACH_MIN_M = 200;
export const APPROACH_MAX_M = 600;

/**
 * Distance before stop `i` at which it is announced: about APPROACH_SECONDS at
 * the timetable's speed on the segment that leads to it, kept within bounds.
 */
export function approachDistance(stops: readonly StopTime[], alongs: readonly number[], i: number): number {
  const prev = stops[i - 1];
  const cur = stops[i];
  const a = alongs[i - 1];
  const b = alongs[i];
  if (!prev || !cur || a === undefined || b === undefined) return APPROACH_MIN_M;
  const seconds = cur.arrival - prev.departure;
  const speed = seconds > 0 ? (b - a) / seconds : 0;
  return Math.min(APPROACH_MAX_M, Math.max(APPROACH_MIN_M, speed * APPROACH_SECONDS));
}

/**
 * True when the bus is close to stop `i` and it is time to announce it. With a
 * position along the line: within the approach distance and not yet passed.
 * Without one: within APPROACH_SECONDS of the scheduled arrival. The first stop
 * is never "approached": the course announcement already names it.
 */
export function isApproaching(
  stops: readonly StopTime[],
  alongs: readonly number[],
  i: number,
  position: number | null,
  nowSec: number,
): boolean {
  const s = stops[i];
  if (i <= 0 || !s) return false;
  const at = alongs[i];
  if (position !== null && at !== undefined) {
    const left = at - position;
    return left > -PASSED_STOP_M && left <= approachDistance(stops, alongs, i);
  }
  const left = s.arrival - nowSec;
  return left >= 0 && left <= APPROACH_SECONDS;
}

/**
 * Metres left along the course line to stop `i` from the bus position, or null
 * without a position. Measured on the line (the bus's path), never as the crow flies.
 */
export function distanceToStop(alongs: readonly number[], i: number, position: number | null): number | null {
  const at = alongs[i];
  if (position === null || at === undefined) return null;
  return Math.max(0, at - position);
}

/** Rounds a distance the way a driver reads it: 10 m steps up close, 50 m below 1 km, 100 m beyond. */
function roundDistance(m: number): number {
  if (m < 100) return Math.round(m / 10) * 10;
  if (m < 1000) return Math.round(m / 50) * 50;
  return Math.round(m / 100) * 100;
}

/** Short distance for the screen: "350 m", "1,2 km". */
export function formatDistance(m: number): string {
  const r = roundDistance(m);
  if (r < 1000) return `${r} m`;
  const km = r / 1000;
  return `${Number.isInteger(km) ? km : km.toFixed(1).replace(".", ",")} km`;
}

/** Distance as the voice says it: "350 mètres", "1 kilomètre 200", "2 kilomètres". */
export function spokenDistance(m: number): string {
  const r = roundDistance(m);
  if (r < 1000) return `${r} mètres`;
  const km = Math.floor(r / 1000);
  const rest = r - km * 1000;
  return `${km} ${km > 1 ? "kilomètres" : "kilomètre"}${rest > 0 ? ` ${rest}` : ""}`;
}
