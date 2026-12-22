import { ARRIVED_M, OFF_ROUTE_M, PASSED_STOP_M, activeStep, haversine, stepAt, type DayLeg, type DriveStep, type HeldFix, type LatLon } from "@copibus/core";

/**
 * From one course to the next at the terminus. A bus often waits a few tens of metres before the
 * stop (Ninane, Place, 22/12: 40 m), so reaching the very stop cannot be the only sign that a
 * course is over; and "Suivant" touched there means "I am done", not "let me have a look".
 */

/** Parked this close before the last stop, a late course is over... */
export const PARKED_M = 100;
/** ...once the bus has stood still this long: longer than most lights. */
export const PARKED_MS = 30_000;
/** Standing this long there, Ève already tells the pause (the screen waits for PARKED_MS). */
export const SETTLED_MS = 5_000;
/** Within this distance of the end, "Suivant" ends the step under way. */
export const DONE_M = 200;
/** GPS noise allowed around a bus that stands still. */
const STILL_M = 30;
/** Faster than this (m/s), the bus is rolling. */
const ROLLING_MS = 1.5;

/** Where the bus has been standing, and since when (ms). */
export interface Standing {
  readonly pos: LatLon;
  readonly since: number;
}

/** Follows a standing bus from one precise fix to the next; it starts afresh whenever the bus moves. */
export function standing(prev: Standing | null, pos: LatLon, speed: number | null, nowMs: number): Standing {
  const moved = prev === null || (speed !== null && speed > ROLLING_MS) || haversine(prev.pos, pos) > STILL_M;
  return moved ? { pos, since: nowMs } : prev;
}

/** The last precise fix, as matched to a step. */
export interface ChainFix {
  readonly pos: LatLon;
  readonly along: number | null;
  readonly off: number | null;
  /** How long the bus had been standing still at this fix (ms). */
  readonly stillMs: number;
}

/** Metres left to the last stop once every other stop is behind and the bus is on its line; null otherwise. */
function leftToTerminus(alongs: readonly number[], fix: ChainFix): number | null {
  const end = alongs.at(-1);
  if (end === undefined || fix.along === null || fix.off === null || fix.off > OFF_ROUTE_M) return null;
  if (fix.along <= (alongs.at(-2) ?? 0) + PASSED_STOP_M) return null;
  return end - fix.along;
}

/** The bus is at the end of its course: at the last stop, or parked just before it. */
export function arrivedAt(alongs: readonly number[], fix: ChainFix, parkedMs: number = PARKED_MS): boolean {
  const left = leftToTerminus(alongs, fix);
  return left !== null && (left <= ARRIVED_M || (left <= PARKED_M && fix.stillMs >= parkedMs));
}

/** A pause at the same place, or a stay at the depot: nothing is guided, the driver may move on at any time. */
const isWait = (s: DriveStep | undefined): boolean => s?.kind === "depot" || (s?.kind === "transfer" && !s.empty);

/**
 * True when asking for step `target` moves the guidance on instead of only looking ahead: the step
 * under way is a wait or is ending here, and nothing but waits lies between the two.
 */
export function movesOn<L extends DayLeg>(steps: readonly DriveStep<L>[], active: number, target: number, alongs: readonly number[], fix: ChainFix | null): boolean {
  if (target <= active) return false;
  const now = steps[active];
  if (!steps.slice(active + 1, target).every(isWait)) return false;
  if (isWait(now)) return true;
  if (!now || !fix) return false;
  if (now.kind === "course") {
    const left = leftToTerminus(alongs, fix);
    return left !== null && left <= DONE_M;
  }
  return now.kind === "transfer" && haversine(fix.pos, [now.to.stop.lat, now.to.stop.lon]) <= DONE_M;
}

/**
 * The step the clock and the bus agree on, whatever the driver touched before: the timetable's, or
 * the late course the bus is still driving (`late`: null once it is over).
 */
export function followedStep<L extends DayLeg>(steps: readonly DriveStep<L>[], nowSec: number, late: HeldFix | null): number {
  return activeStep(steps, nowSec, stepAt(steps, nowSec), late);
}
