import { haversine, type LatLon } from "./geo.ts";
import { TURNAROUND, type TurnManeuver } from "./guidance.ts";

/**
 * U-turns read from the GTFS shape itself. School courses (line 389) go up a
 * side road to a school or a quarry and come back the same way: the shape runs
 * back on its own track. Valhalla's map matching misses these U-turns or turns
 * them into a cluster of bogus turns, so they are found here, from the official
 * geometry, and said as "fais demi-tour".
 */
export interface Turnaround {
  /** Metres along the course line where the bus turns back. */
  readonly along: number;
  /** Name of the last stop served before turning back. */
  readonly after: string | null;
}

/**
 * How the driver actually turns at each school spur, in his words (Thierry,
 * 19/12, annotated Street View captures). Keyed by the GTFS stop served just
 * before the U-turn. A spot not listed gets the plain "fais demi-tour".
 */
export const TURNAROUND_SPOTS: Readonly<Record<string, string>> = Object.freeze({
  "PRAYON Fours à Chaux": "fais demi-tour au niveau de la carrière",
  "PRAYON La Brouck église": "fais demi-tour au carrefour de la rue de la Vesdre",
  "FRAIPONT Ecole d'Havegnée": "fais le tour du rond-point devant l'école d'Havegnée",
});

/** Sampling step along the line (metres). */
const STEP_M = 5;
/** Points this far either side of the tip must lie on the same road... */
const ARMS_M = [40, 80] as const;
/** ...that is, within this distance of each other (metres). */
const SAME_ROAD_M = 20;
/** Samples closer than this belong to the same U-turn. */
const CLUSTER_M = 15;
/** A Valhalla maneuver this close to a U-turn tip is an artefact of it. */
export const TURNAROUND_ARTEFACT_M = 40;
/** A U-turn already in the maneuver file (Valhalla 12/13) this close to a tip is the same U-turn: said once. */
const SAME_UTURN_M = 150;

function cumulative(line: readonly LatLon[]): number[] {
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    cum.push((cum[i - 1] ?? 0) + (a && b ? haversine(a, b) : 0));
  }
  return cum;
}

function pointAt(line: readonly LatLon[], cum: readonly number[], s: number): LatLon {
  const total = cum[cum.length - 1] ?? 0;
  if (s <= 0) return line[0] as LatLon;
  if (s >= total) return line[line.length - 1] as LatLon;
  let lo = 1;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((cum[mid] ?? 0) <= s) lo = mid + 1;
    else hi = mid;
  }
  const a = line[lo - 1] as LatLon;
  const b = line[lo] as LatLon;
  const seg = (cum[lo] ?? 0) - (cum[lo - 1] ?? 0);
  const t = seg > 0 ? (s - (cum[lo - 1] ?? 0)) / seg : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/**
 * Positions along `line` where it doubles back on itself: the points 40 m and
 * 80 m before and after lie on top of each other. A loop around a block or a
 * station square does not match: its two sides are apart.
 */
export function findTurnarounds(line: readonly LatLon[]): number[] {
  if (line.length < 2) return [];
  const cum = cumulative(line);
  const total = cum[cum.length - 1] ?? 0;
  const reach = ARMS_M[ARMS_M.length - 1] ?? 0;
  const clusters: number[][] = [];
  for (let s = reach; s <= total - reach; s += STEP_M) {
    const back = ARMS_M.every((d) => haversine(pointAt(line, cum, s - d), pointAt(line, cum, s + d)) < SAME_ROAD_M);
    if (!back) continue;
    const last = clusters[clusters.length - 1];
    const prev = last?.[last.length - 1];
    if (last && prev !== undefined && s - prev <= CLUSTER_M) last.push(s);
    else clusters.push([s]);
  }
  return clusters.map((c) => c[Math.floor(c.length / 2)] ?? 0);
}

/** The course's U-turns, each with the stop served just before it. */
export function courseTurnarounds(
  line: readonly LatLon[],
  stops: readonly { readonly stop: { readonly name: string } }[],
  stopAlongs: readonly number[],
): Turnaround[] {
  return findTurnarounds(line).map((along) => {
    let after: string | null = null;
    stops.forEach((s, i) => {
      const a = stopAlongs[i];
      if (a !== undefined && a <= along + 30) after = s.stop.name;
    });
    return { along, after };
  });
}

/**
 * The precomputed maneuvers with the shape's U-turns added, and the bogus
 * turns Valhalla made of them taken out. Sorted along the line.
 */
export function withTurnarounds(
  maneuvers: readonly TurnManeuver[] | undefined,
  turnarounds: readonly Turnaround[],
  label: (stopName: string) => string = (s) => s,
): TurnManeuver[] {
  const base = (maneuvers ?? []).filter((m) =>
    turnarounds.every((t) => {
      const gap = Math.abs(m.along - t.along);
      return gap > TURNAROUND_ARTEFACT_M && !((m.type === 12 || m.type === 13) && gap <= SAME_UTURN_M);
    }),
  );
  const added = turnarounds.map((t): TurnManeuver => {
    const say = t.after ? TURNAROUND_SPOTS[t.after] : undefined;
    const m: TurnManeuver = { type: TURNAROUND, along: t.along, street: t.after ? label(t.after) : null };
    return say ? { ...m, say } : m;
  });
  return [...base, ...added].sort((a, b) => a.along - b.along);
}
