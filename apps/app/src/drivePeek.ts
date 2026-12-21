import { OFF_ROUTE_M, haversine, projectOnLine, type LatLon } from "@copibus/core";

/** Leaves the driver time to look at the step he asked for before the guidance comes back by itself. */
export const PEEK_MS = 15_000;
/** Faster than this (m/s), the bus is driving, not waiting at a terminus. */
const DRIVING_MS = 4;
/** This close to the end of the line, the driver may well be done with the course. */
const NEAR_END_M = 200;

export interface PeekFix {
  readonly pos: LatLon;
  readonly speed: number | null;
}

/** Metres to the line (infinite when there is none). */
const offOf = (line: readonly LatLon[], pos: LatLon) => projectOnLine(line, pos)?.off ?? Infinity;

/** The bus is on this course's line and still has road to do on it. */
export function stillOnCourse(line: readonly LatLon[], pos: LatLon): boolean {
  const end = line.at(-1);
  return end !== undefined && offOf(line, pos) <= OFF_ROUTE_M && haversine(pos, end) > NEAR_END_M;
}

/**
 * "Suivant" touched by mistake on the road used to silence Ève for good. When the bus keeps driving
 * the course the driver left on screen, and not the one shown, the guidance takes it back.
 */
export function backToCourse(fix: PeekFix, left: readonly LatLon[], shown: readonly LatLon[] | null, sinceMs: number): boolean {
  if (sinceMs < PEEK_MS || fix.speed === null || fix.speed < DRIVING_MS) return false;
  // Out and back on the same streets: both fit, the driver decides.
  return stillOnCourse(left, fix.pos) && !(shown && offOf(shown, fix.pos) <= OFF_ROUTE_M);
}
