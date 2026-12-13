import { findCourseTrip, parseServiceTime, type CourseMatch, type DutyEntry, type DutyPlan, type DutyVersion, type LinePackage } from "@copibus/core";

/**
 * Each in-service entry's course looked up in the TEC timetable of `ymd`;
 * null for the other entries. An in-service entry without a course number
 * cannot be checked: it is "invalid-course", never skipped. The start time
 * only breaks ties; it never makes a course match.
 */
export function courseMatches(entries: readonly DutyEntry[], packages: readonly LinePackage[], ymd: string): (CourseMatch | null)[] {
  return entries.map((e) => {
    if (e.kind !== "COM") return null;
    if (!e.course) return { status: "invalid-course" };
    let start: number | undefined;
    try {
      start = parseServiceTime(e.start);
    } catch {
      start = undefined;
    }
    return findCourseTrip(packages, e.course, ymd, start);
  });
}

/** What the service card says about a day, in one word. */
export type DayStatus = "verified" | "gap" | "missing" | "none" | "off" | "check" | "loading";

export const DAY_STATUS_LABELS: Record<DayStatus, string> = {
  verified: "Vérifié TEC",
  gap: "Écart avec TEC",
  missing: "Version manquante",
  none: "Rien de prévu",
  off: "Sans service",
  check: "À vérifier",
  loading: "Chargement…",
};

/**
 * The status of a day. "verified" only when every course of the version is
 * found in the TEC timetable at the time the sheet gives; any doubt is
 * "gap" or "check", never "verified". A version Copibus does not have is
 * "missing": the sheet must be scanned, no other version stands in for it.
 */
export function dayStatus(
  service: string | null,
  network: "loading" | "error" | "ok",
  plan: DutyPlan | null,
  matches: readonly (CourseMatch | null)[] | null,
): DayStatus {
  if (service === null) return "none";
  if (network === "loading") return "loading";
  if (network === "error" || plan === null) return "check";
  switch (plan.status) {
    case "ready": {
      if (matches === null) return "check";
      const courses = matches.filter((m) => m !== null);
      if (courses.length === 0) return "check";
      return courses.every((m) => m.status === "found" && m.departsAtStart) ? "verified" : "gap";
    }
    case "unselected":
      return plan.selection.status === "no-version" ? "missing" : "check";
    case "out-of-range":
    case "no-timetable":
      return "check";
  }
}

const matchCache = new WeakMap<DutyVersion, { packages: readonly LinePackage[]; ymd: string; matches: (CourseMatch | null)[] }>();

/**
 * `courseMatches`, kept per version: the same version, packages and date give
 * the same array, so the step list and the drive map are not rebuilt on every
 * render of the day screen.
 */
export function cachedCourseMatches(version: DutyVersion, packages: readonly LinePackage[], ymd: string): (CourseMatch | null)[] {
  const hit = matchCache.get(version);
  if (hit && hit.packages === packages && hit.ymd === ymd) return hit.matches;
  const matches = courseMatches(version.entries, packages, ymd);
  matchCache.set(version, { packages, ymd, matches });
  return matches;
}
