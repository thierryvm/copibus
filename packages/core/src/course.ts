/**
 * Links a duty course ("L-N": bus line L, trip number N) to the GTFS trip it
 * names. The match is exact and never guessed: a course resolves only when a
 * single running trip of that line's route carries that trip number.
 *
 * A public line number is not an identity (Wallonia has four "65" and six
 * "10"), so the number is first turned into a route_id through a table limited
 * to the depot's lines. A package whose route_id is not that one never matches,
 * even when it shares the number.
 *
 * A TEC route_id is a stable line code plus a publication suffix
 * ("gr:tec:L0065-24185"). The suffix can change when TEC republishes the
 * feed, so routes are compared on the line code alone: a refreshed package
 * keeps matching, and another "65" (B0065, C0065, N2650) still never does.
 */
import { tripsOn, type LinePackage, type Trip } from "./network.ts";

export interface CourseRef {
  readonly line: string;
  readonly number: string;
}

/** Public line number → GTFS route_id, for the lines the Banneux depot drives. */
export const DEPOT_ROUTES: Readonly<Record<string, string>> = Object.freeze({
  "64": "gr:tec:L0064-24183",
  "65": "gr:tec:L0065-24185",
  "362": "gr:tec:L0362-24188",
  "465": "gr:tec:L0465-24189",
  "265": "gr:tec:L0265-20222",
  "389": "gr:tec:L0389-24121",
});

/** The stable part of a route_id: everything before the publication suffix. */
export function routeLineCode(routeId: string): string {
  return routeId.replace(/-[0-9]+$/, "");
}

const COURSE = /^([0-9A-Za-z]+)-([0-9]+)$/;

/** Splits "64-12" into line "64" and trip number "12"; null when the text is not a course. */
export function parseCourse(course: string): CourseRef | null {
  const m = COURSE.exec(course.trim());
  if (!m?.[1] || !m[2]) return null;
  return { line: m[1], number: m[2] };
}

export type CourseMatch =
  | {
      readonly status: "found";
      readonly trip: Trip;
      readonly pkg: LinePackage;
      /** False when the trip leaves at another time than the duty says: show both, trust neither blindly. */
      readonly departsAtStart: boolean;
    }
  | { readonly status: "invalid-course" }
  | { readonly status: "unknown-line"; readonly line: string }
  | { readonly status: "none" }
  | { readonly status: "ambiguous"; readonly count: number };

/**
 * Finds the trip of `course` running on service date `ymd` among the loaded
 * packages. `startSeconds` (the task's start, seconds after midnight) only
 * breaks a tie between several trips with the same number; it never picks a
 * trip on its own. `routes` maps a line number to its route_id; a number
 * missing from it is an unknown line.
 */
export function findCourseTrip(
  packages: readonly LinePackage[],
  course: string,
  ymd: string,
  startSeconds?: number,
  routes: Readonly<Record<string, string>> = DEPOT_ROUTES,
): CourseMatch {
  const ref = parseCourse(course);
  if (!ref) return { status: "invalid-course" };
  const routeId = Object.hasOwn(routes, ref.line) ? routes[ref.line] : undefined;
  const code = routeId === undefined ? undefined : routeLineCode(routeId);
  const lines = code === undefined ? [] : packages.filter((p) => routeLineCode(p.route.id) === code);
  if (lines.length === 0) return { status: "unknown-line", line: ref.line };

  let hits: { trip: Trip; pkg: LinePackage }[] = [];
  for (const pkg of lines) {
    for (const trip of tripsOn(pkg, ymd)) if (trip.shortName === ref.number) hits.push({ trip, pkg });
  }
  if (hits.length > 1 && startSeconds !== undefined) {
    const atStart = hits.filter((h) => h.trip.times[0]?.departure === startSeconds);
    if (atStart.length > 0) hits = atStart;
  }
  if (hits.length === 0) return { status: "none" };
  if (hits.length > 1) return { status: "ambiguous", count: hits.length };
  const [hit] = hits;
  if (!hit) return { status: "none" };
  const departure = hit.trip.times[0]?.departure;
  return {
    status: "found",
    trip: hit.trip,
    pkg: hit.pkg,
    departsAtStart: startSeconds === undefined || departure === startSeconds,
  };
}
