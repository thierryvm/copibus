/**
 * Driving mode logic: turns the day's legs into a sequence of steps (courses,
 * transfers between them, end of service), picks the step that matches the
 * clock, and follows the bus along the current leg's shape to name the next
 * stop. Pure functions, no browser APIs, so the app stays a thin layer.
 */
import { haversine, type DayLeg, type LatLon } from "./geo.ts";
import type { DutyEntry } from "./duty.ts";
import type { Stop, StopTime } from "./network.ts";
import { parseServiceTime } from "./time.ts";

/** Two stops closer than this are the same place: a pause, not an empty run. */
export const SAME_PLACE_M = 400;
/** A stop counts as passed once the bus is this far beyond it along the line. */
export const PASSED_STOP_M = 15;
/** Further than this from the line, the bus is off its route. */
export const OFF_ROUTE_M = 150;

/**
 * The Banneux bus depot, Place du Village (public place, OpenStreetMap). It is
 * not a TEC stop, so it gets its own id that no GTFS stop can take.
 */
export const BANNEUX_DEPOT: Stop = {
  id: "depot:banneux",
  name: "Banneux Dépôt",
  lat: 50.5413,
  lon: 5.7388,
  quai: null,
  parent: null,
  parent_name: null,
};

/**
 * The Sprimont depot of the operator, Grand'Route at Florzé (public register).
 * Placed at the TEC stop in front of it, "FLORZE Garage AB Liégeois", until
 * the yard entrance is confirmed on site.
 */
export const SPRIMONT_DEPOT: Stop = {
  id: "depot:sprimont",
  name: "Sprimont Dépôt",
  lat: 50.48299,
  lon: 5.66657,
  quai: null,
  parent: null,
  parent_name: null,
};

/** The depot a sheet line names: Sprimont (or Florzé) or Banneux; `fallback` when it names none. */
export function depotOfPlace(place: string, fallback: Stop = BANNEUX_DEPOT): Stop {
  if (/sprimont|florz/i.test(place)) return SPRIMONT_DEPOT;
  if (/banneux/i.test(place)) return BANNEUX_DEPOT;
  return fallback;
}

/** "Dépôt de Banneux", "Dépôt de Sprimont": how the driver names a depot. */
export function depotLabel(stop: Stop): string {
  return stop.id === SPRIMONT_DEPOT.id ? "Dépôt de Sprimont" : "Dépôt de Banneux";
}

/** A time at the depot: taking up service, a break, or the end of the day. */
export interface DepotVisit {
  readonly phase: "prise" | "coupure" | "fin";
  /** Seconds after midnight the visit starts (service taken, bus brought back). */
  readonly start: number;
  /** Seconds after midnight the bus leaves the depot; ignored for "fin". */
  readonly leave: number;
  /** Which depot, from the sheet line; the caller's default depot when absent. */
  readonly stop?: Stop;
}

const DEPOT_PLACE = /d[ée]p[ôo]t/i;

const timeOf = (hhmm: string | undefined): number | null => {
  if (hhmm === undefined) return null;
  try {
    return parseServiceTime(hhmm);
  } catch {
    return null;
  }
};

/**
 * Where the duty sheet sends the driver to the depot: taking up service (a
 * line at the depot before any run), breaks spent at the depot, and the end of
 * the day there. The bus leaves at the next line's time. Each visit takes the
 * depot its line names; a bare "Dépôt" takes `fallback`, the version's depot.
 */
export function depotVisits(entries: readonly DutyEntry[], fallback: Stop = BANNEUX_DEPOT): DepotVisit[] {
  const visits: DepotVisit[] = [];
  let started = false;
  entries.forEach((e, i) => {
    const atDepot = DEPOT_PLACE.test(e.place);
    const start = timeOf(e.start);
    const leave = timeOf(entries[i + 1]?.start) ?? start;
    if (start !== null && leave !== null && atDepot) {
      const stop = depotOfPlace(e.place, fallback);
      if (!started && e.kind === "other") visits.push({ phase: "prise", start, leave, stop });
      else if (e.kind === "break") visits.push({ phase: "coupure", start, leave, stop });
      else if (e.kind === "end") visits.push({ phase: "fin", start, leave: start, stop });
    }
    if (e.kind === "COM" || e.kind === "HLP") started = true;
  });
  return visits;
}

/** Why an empty run is driven: between two courses, out of the depot, back to it. */
export type TransferRole = "between" | "out" | "in";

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
      readonly role: TransferRole;
    }
  | {
      readonly kind: "depot";
      readonly phase: "prise" | "coupure";
      readonly at: StopTime;
      readonly start: number;
      readonly end: number;
    }
  | { readonly kind: "end"; readonly at: StopTime | null; readonly start: number };

const where = (t: StopTime): LatLon => [t.stop.lat, t.stop.lon];

const atDepot = (depot: Stop, time: number): StopTime => ({ stop: depot, arrival: time, departure: time, dist_m: 0 });

type Item<L> = { readonly leg: L; readonly first: StopTime; readonly last: StopTime } | { readonly visit: DepotVisit };

const itemStart = <L>(i: Item<L>): number => ("visit" in i ? i.visit.start : i.first.departure);

/**
 * Courses in order, the empty runs between them, and the end of service. With
 * depot visits (taking up service, breaks, end of the day at the depot), the
 * steps also take the bus out of the depot and back to it, so the driver always
 * sees where the day starts, pauses, resumes and ends.
 */
export function driveSteps<L extends DayLeg>(
  legs: readonly L[],
  depot?: { readonly stop: Stop; readonly visits: readonly DepotVisit[] },
): DriveStep<L>[] {
  const items: Item<L>[] = [];
  for (const leg of legs) {
    const first = leg.stops[0];
    const last = leg.stops[leg.stops.length - 1];
    if (first && last) items.push({ leg, first, last });
  }
  for (const visit of depot?.visits ?? []) items.push({ visit });
  // Stable sort: a visit and a course at the same minute keep the visit first
  // only when it was listed first, which never happens (legs come first) unless
  // the visit truly starts earlier.
  items.sort((a, b) => itemStart(a) - itemStart(b));

  const steps: DriveStep<L>[] = [];
  let lastStop: StopTime | null = null;
  let ended = false;
  for (let i = 0; i < items.length && !ended; i++) {
    const item = items[i];
    if (!item) continue;
    const next = items[i + 1];
    if ("visit" in item) {
      const { visit } = item;
      const stop = visit.stop ?? depot?.stop;
      if (!stop) continue;
      if (visit.phase === "fin") {
        steps.push({ kind: "end", at: atDepot(stop, visit.start), start: visit.start });
        ended = true;
        continue;
      }
      steps.push({ kind: "depot", phase: visit.phase, at: atDepot(stop, visit.start), start: visit.start, end: visit.leave });
      lastStop = atDepot(stop, visit.leave);
      if (next && !("visit" in next)) {
        steps.push({
          kind: "transfer",
          from: lastStop,
          to: next.first,
          start: visit.leave,
          end: next.first.departure,
          empty: true,
          role: "out",
        });
      }
      continue;
    }
    steps.push({ kind: "course", leg: item.leg, start: item.first.departure, end: item.last.arrival });
    lastStop = item.last;
    if (!next) continue;
    if ("visit" in next) {
      const stop = next.visit.stop ?? depot?.stop;
      if (!stop) continue;
      steps.push({
        kind: "transfer",
        from: item.last,
        to: atDepot(stop, next.visit.start),
        start: item.last.arrival,
        end: next.visit.start,
        empty: true,
        role: "in",
      });
    } else {
      steps.push({
        kind: "transfer",
        from: item.last,
        to: next.first,
        start: item.last.arrival,
        end: next.first.departure,
        empty: haversine(where(item.last), where(next.first)) > SAME_PLACE_M,
        role: "between",
      });
    }
  }
  if (!ended) steps.push({ kind: "end", at: lastStop, start: lastStop ? lastStop.arrival : 0 });
  return steps;
}

/**
 * True when the GPS position is close enough to the step's route (its line or
 * its stops) that following the bus on the map makes sense. Far away (at home,
 * preparing the day), the map shows the step itself instead of the phone.
 */
export const NEAR_ROUTE_M = 1500;

export function nearRoute(line: readonly LatLon[], stops: readonly StopTime[], pos: LatLon, maxM = NEAR_ROUTE_M): boolean {
  if (line.length > 0) {
    const p = projectOnLine(line, pos);
    if (p && p.off <= maxM) return true;
  }
  return stops.some((s) => haversine(where(s), pos) <= maxM);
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

/** How long a late course keeps the screen after its planned arrival. */
export const HOLD_MAX_S = 30 * 60;
/** Closer than this to the last stop, the course counts as arrived. */
export const ARRIVED_M = 30;

/** The last GPS fix, as matched to the step it was projected on. */
export interface HeldFix {
  readonly step: number;
  /** Metres left to the course's last stop, or null when unknown. */
  readonly remainingM: number | null;
  /** Metres from the course line, or null when unknown. */
  readonly offM: number | null;
}

/**
 * The step to show: the clock's, unless the bus is still driving an earlier
 * course (late running). A course is held while the last fix is on its line,
 * short of its last stop, and no more than HOLD_MAX_S past its planned end.
 */
export function activeStep<L extends DayLeg>(
  steps: readonly DriveStep<L>[],
  nowSec: number,
  clockIdx: number,
  last: HeldFix | null,
  offRouteM: number = OFF_ROUTE_M,
): number {
  if (!last || last.step >= clockIdx) return clockIdx;
  const held = steps[last.step];
  if (held?.kind !== "course") return clockIdx;
  if (nowSec > held.end + HOLD_MAX_S) return clockIdx;
  if (last.offM === null || last.offM > offRouteM) return clockIdx;
  if (last.remainingM === null || last.remainingM <= ARRIVED_M) return clockIdx;
  return last.step;
}

export interface LineProjection {
  /** Metres along the line to the closest point. */
  readonly along: number;
  /** Metres from the point to the line. */
  readonly off: number;
}

/** Fastest a bus is taken to drive (m/s, about 90 km/h): how far it can be since the last fix. */
export const MAX_BUS_SPEED_MS = 25;
/** Default reach ahead of the hint when the time since the last fix is unknown. */
export const DEFAULT_AHEAD_M = 2000;
/** A segment running against the GPS heading by more than this is the other pass of the street. */
export const OPPOSITE_HEADING_DEG = 100;
/** Cost, in metres of distance to the line, of matching a fix to a segment driven the other way. */
export const OPPOSITE_HEADING_PENALTY_M = 500;

/** Ahead of the last known position, this much is free of penalty (a few GPS fixes)... */
const AHEAD_FREE_M = 150;
/** ...then each metre further costs this many metres of distance to the line. */
const AHEAD_COST = 0.05;

/** Extra hints that keep a fix on the right pass of a street the line drives twice. */
export interface ProjectOptions {
  /** Compass heading of the bus (GPS, while moving), degrees from north; null when unknown. */
  readonly heading?: number | null;
  /**
   * How far ahead of the hint the bus can plausibly be (see {@link reachAhead}).
   * Beyond it, each metre costs a metre of distance to the line.
   */
  readonly maxAheadM?: number;
}

/**
 * How far the bus can have moved along its line since the last fix:
 * `elapsedS` seconds at MAX_BUS_SPEED_MS, plus the GPS error and a margin,
 * capped at DEFAULT_AHEAD_M. A fix one second later cannot be 800 m further.
 */
export function reachAhead(elapsedS: number, accuracyM = 0): number {
  const s = Number.isFinite(elapsedS) && elapsedS > 0 ? elapsedS : 0;
  return Math.min(DEFAULT_AHEAD_M, 60 + Math.max(0, accuracyM) + s * MAX_BUS_SPEED_MS);
}

/** Smallest angle between two bearings, in degrees [0, 180]. */
function angleGap(a: number, b: number): number {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
}

/**
 * Closest point of the polyline to `point`. A line can pass the same street
 * twice (loops, out and back, the Banneux Esplanade and Place du Village): the
 * match must stay on the pass the bus is really driving. `hintAlong`, the last
 * known position, keeps it close: going back more than 50 m costs, and so does
 * going further ahead than `options.maxAheadM`. With `options.heading`, a
 * segment driven the other way costs OPPOSITE_HEADING_PENALTY_M, so the return
 * pass of a street is never taken for the way out. Ahead, the nearest pass
 * wins: on a school spur (line 389) the way back lies a few hundred metres
 * further along, on the very same road, and a GPS fix a metre closer to it
 * must not skip the spur.
 */
export function projectOnLine(
  line: readonly LatLon[],
  point: LatLon,
  hintAlong?: number,
  options: ProjectOptions = {},
): LineProjection | null {
  const first = line[0];
  if (!first) return null;
  const kx = Math.cos((point[0] * Math.PI) / 180) * 111_320;
  const ky = 110_574;
  const xy = (p: LatLon): [number, number] => [(p[1] - point[1]) * kx, (p[0] - point[0]) * ky];
  if (line.length === 1) {
    const [x, y] = xy(first);
    return { along: 0, off: Math.hypot(x, y) };
  }
  const heading = options.heading ?? null;
  const useHeading = heading !== null && Number.isFinite(heading);
  const maxAhead = options.maxAheadM ?? DEFAULT_AHEAD_M;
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
      else {
        if (along > hintAlong + AHEAD_FREE_M) penalty = (along - hintAlong - AHEAD_FREE_M) * AHEAD_COST;
        if (along > hintAlong + maxAhead) penalty += along - hintAlong - maxAhead;
      }
    }
    if (useHeading && seg > 1) {
      const segHeading = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
      if (angleGap(segHeading, heading) > OPPOSITE_HEADING_DEG) penalty += OPPOSITE_HEADING_PENALTY_M;
    }
    if (off + penalty < bestScore) {
      bestScore = off + penalty;
      best = { along, off };
    }
    walked += seg;
  }
  return best;
}

/** The last good fix on a line: where along it, and when (ms). */
export interface LineTrack {
  readonly along: number;
  readonly time: number;
}

/**
 * Matches a GPS fix to the line the way driving mode does: near the last good
 * fix (`track`), no further ahead than the bus can have driven since, and on
 * the pass that runs the way the bus is heading. Without a track (first fix of
 * a step) only the heading guides it.
 */
export function matchFix(
  line: readonly LatLon[],
  pos: LatLon,
  track: LineTrack | null,
  heading: number | null,
  accuracyM: number,
  nowMs: number,
): LineProjection | null {
  if (line.length < 2) return null;
  return projectOnLine(line, pos, track?.along, {
    heading,
    ...(track ? { maxAheadM: reachAhead((nowMs - track.time) / 1000, accuracyM) } : {}),
  });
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

/**
 * The next stop, never going back: once the bus has been seen past a stop
 * (`reached`, the furthest next stop so far on this course), GPS noise that
 * drags the position back cannot bring that stop up again. Null (last stop
 * behind) stays null.
 */
export function forwardNextStop(reached: number | null, computed: number | null): number | null {
  if (computed === null || reached === null) return computed;
  return Math.max(reached, computed);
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
