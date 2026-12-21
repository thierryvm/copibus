import { OFF_ROUTE_M, haversine, headingAlong, matchFix, projectOnLine, type LatLon, type LineProjection, type LineTrack } from "@copibus/core";

/** Leaves the driver time to look at the step he asked for before the guidance comes back by itself. */
export const PEEK_MS = 15_000;
/** Without a usable position this long, a late course is no longer held: the clock decides again. */
export const BLIND_HOLD_MS = 180_000;
/** Faster than this (m/s), the bus is driving, not waiting at a terminus. */
const DRIVING_MS = 4;
/** This close to the end of the line, the driver may well be done with it. */
const NEAR_END_M = 200;
/** No position on the line for this long: the bus may be far ahead of the last one. */
const LONG_GAP_MS = 60_000;
/** Heading and line further apart than this: the bus drives the road the other way. */
const SAME_WAY_DEG = 90;
/** GPS error allowed when checking that the bus is further along than it was. */
const BACKWARD_M = 50;

export interface PeekFix {
  readonly pos: LatLon;
  readonly speed: number | null;
  /** Compass heading while moving, or null. */
  readonly heading: number | null;
}

/** Metres along `line` when the bus is driving it, in its direction; null otherwise or when unknown. */
function drivenAlong(line: readonly LatLon[], fix: PeekFix, hint?: number): number | null {
  if (fix.speed === null || fix.speed < DRIVING_MS || fix.heading === null) return null;
  const near = projectOnLine(line, fix.pos, hint, { heading: fix.heading });
  // Not around the last known place: after a long loss of GPS, it may be anywhere on the line.
  const at = near && near.off > OFF_ROUTE_M && hint !== undefined ? projectOnLine(line, fix.pos, undefined, { heading: fix.heading }) : near;
  if (!at || at.off > OFF_ROUTE_M) return null;
  const way = headingAlong(line, at.along);
  if (way === null) return null;
  const gap = Math.abs(((fix.heading - way + 540) % 360) - 180);
  return gap <= SAME_WAY_DEG ? at.along : null;
}

const farFromEnd = (line: readonly LatLon[], pos: LatLon) => {
  const end = line.at(-1);
  return end !== undefined && haversine(pos, end) > NEAR_END_M;
};

/**
 * Places a fix on the line under way. Near the last good place first; when the GPS was lost long
 * enough for the bus to be further than that search goes, anywhere ahead of it.
 */
export function placeOnLine(line: readonly LatLon[], pos: LatLon, track: LineTrack | null, heading: number | null, accuracyM: number, nowMs: number): LineProjection | null {
  const near = matchFix(line, pos, track, heading, accuracyM, nowMs);
  if (!near || !track || heading === null || near.off <= OFF_ROUTE_M || nowMs - track.time < LONG_GAP_MS) return near;
  const far = matchFix(line, pos, null, heading, accuracyM, nowMs);
  return far && far.off <= OFF_ROUTE_M && far.along >= track.along ? far : near;
}

/**
 * "Suivant" touched by mistake on the road used to silence Ève for good. When the bus keeps driving
 * the step under way (`active`) and not only stands there, the guidance takes the screen back. An
 * empty run back over the road just driven is not that course any more: the direction tells, and a
 * step already seen at its terminus (`arrived`) is over for the driver, whatever the clock says.
 */
export function backToGuidance(fix: PeekFix, active: readonly LatLon[], sinceMs: number, arrived = false): boolean {
  return !arrived && sinceMs >= PEEK_MS && farFromEnd(active, fix.pos) && drivenAlong(active, fix) !== null;
}

/**
 * A late course is given up when the bus leaves its line after the planned end (a diversion, or the
 * driver is done). Back on the line, going the right way and past the point where it left, and not
 * on the way of the step the clock moved to: the course goes on.
 */
export function regainsCourse(fix: PeekFix, course: readonly LatLon[], leftAlong: number, now: readonly LatLon[] | null): boolean {
  if (!farFromEnd(course, fix.pos)) return false;
  const along = drivenAlong(course, fix, leftAlong);
  return along !== null && along >= leftAlong - BACKWARD_M && !(now && drivenAlong(now, fix) !== null);
}
