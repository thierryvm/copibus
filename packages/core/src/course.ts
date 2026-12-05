/**
 * Links a duty course ("L-N": bus line L, trip number N) to the GTFS trip it
 * names. The match is exact and never guessed: a course resolves only when a
 * single running trip carries that line and that trip number.
 */
import { tripsOn, type LinePackage, type Trip } from "./network.ts";

export interface CourseRef {
  readonly line: string;
  readonly number: string;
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
 * trip on its own.
 */
export function findCourseTrip(
  packages: readonly LinePackage[],
  course: string,
  ymd: string,
  startSeconds?: number,
): CourseMatch {
  const ref = parseCourse(course);
  if (!ref) return { status: "invalid-course" };
  const lines = packages.filter((p) => p.route.short_name === ref.line);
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
