import { ARRIVED_M, OFF_ROUTE_M, PASSED_STOP_M, activeStep, haversine, isAnnounced, stepAt, type DayLeg, type DriveStep, type HeldFix, type LatLon, type TurnManeuver } from "@copibus/core";

/**
 * From one course to the next at the terminus. A bus often waits a few tens of metres before the
 * stop (Ninane, Place, 22/12: 40 m), so reaching the very stop cannot be the only sign that a
 * course is over; and "Suivant" touched there means "I am done", not "let me have a look".
 *
 * The other way round, being close is not being done: at Aywaille Gare the last 100 m go round the
 * station square, and a late bus lost its line, its last turn and Ève there, while still rolling
 * (24/12, 16:07). A course ends once the bus has stopped, never because it draws near.
 */

/** Parked this close before the last stop with no turn left to make, a late course is over... */
export const PARKED_M = 60;
/** ...once the bus has stood still this long: longer than most lights. */
export const PARKED_MS = 30_000;
/** Further back, or before a last turn, it is more likely a light or a queue... */
export const QUEUE_M = 100;
/** ...so it takes this long to call it parked. */
export const QUEUE_MS = 120_000;
/** Standing this long at the last stop, the course is over; parked before it, Ève already tells the pause. */
export const SETTLED_MS = 5_000;
/** At the very end of the line and this far beyond it, the bus drove past its last stop. */
const PASSED_END_M = 20;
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

/** Parked where a bus waits before its last stop, with nothing left to guide. */
function inWaitingPlace(left: number, fix: ChainFix, turns: readonly TurnManeuver[]): boolean {
  const along = fix.along ?? 0;
  return left <= PARKED_M && !turns.some((t) => isAnnounced(t) && t.along > along && t.along <= along + left);
}

/**
 * The course is over: the bus has stopped at its last stop, drove past it, or is parked just before
 * it. Until then the line, the turns and Ève stay, however late it is.
 */
export function arrivedAt(alongs: readonly number[], fix: ChainFix, turns: readonly TurnManeuver[]): boolean {
  const left = leftToTerminus(alongs, fix);
  if (left === null) return false;
  if (left <= ARRIVED_M) return fix.stillMs >= SETTLED_MS || (left <= 1 && (fix.off ?? 0) > PASSED_END_M);
  return left <= QUEUE_M && fix.stillMs >= (inWaitingPlace(left, fix, turns) ? PARKED_MS : QUEUE_MS);
}

/** Early enough to tell the pause left: at the last stop, or standing a moment where buses wait before it. */
export function pullsIn(alongs: readonly number[], fix: ChainFix, turns: readonly TurnManeuver[]): boolean {
  const left = leftToTerminus(alongs, fix);
  return left !== null && (left <= ARRIVED_M || (fix.stillMs >= SETTLED_MS && inWaitingPlace(left, fix, turns)));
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
