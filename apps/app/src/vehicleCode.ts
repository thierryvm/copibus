import {
  courseFront,
  dutyServices,
  formatClock,
  parseServiceTime,
  planDutyDay,
  type DutyEntry,
  type DutyVersion,
  type LinePackage,
  type Service,
} from "@copibus/core";
import { cachedCourseMatches } from "./dayStatus.ts";
import type { DriveLeg } from "./Drive.tsx";
import { courseLeg } from "./courseLeg.ts";

/** One course the vehicle code drives today, from the sheet of the service that has it. */
export interface VehicleCourse {
  readonly service: string;
  readonly versionId: string;
  readonly entry: DutyEntry;
  readonly leg: DriveLeg;
  /** GTFS trip id, to pick the drive up again after a reload. */
  readonly tripId: string;
  /** Departure and arrival, seconds since midnight. */
  readonly departure: number;
  readonly arrival: number;
}

/** "505048" from what the driver typed ("505 048", " 505048 "). */
export function normalizeVehicleCode(typed: string): string {
  return typed.replace(/\D/g, "");
}

/** Every vehicle code the catalogue knows, sorted. */
export function knownVehicleCodes(versions: readonly DutyVersion[]): string[] {
  const codes = new Set<string>();
  for (const v of versions) for (const e of v.entries) if (e.vehicle) codes.add(e.vehicle);
  return [...codes].sort();
}

/**
 * The courses a vehicle code (the number typed in the PFE, printed as
 * "Véhicule" on the sheets) drives on `ymd`, in time order: for each service,
 * the version Copibus picks for that day, and in it the courses run with that
 * code. Several services can share a code across the day (the bus changes
 * hands), so the whole day of the code comes back. Only the depot's sheets
 * are used: a code the catalogue does not know gives nothing.
 */
export function vehicleCourses(
  versions: readonly DutyVersion[],
  code: string,
  ymd: string,
  network: { readonly services: readonly Service[]; readonly packages: readonly LinePackage[] },
  region: string,
  feedCovers: boolean,
): VehicleCourse[] {
  const out: VehicleCourse[] = [];
  if (!code) return out;
  for (const service of dutyServices(versions)) {
    if (!versions.some((v) => v.service === service && v.entries.some((e) => e.vehicle === code))) continue;
    const plan = planDutyDay(versions, service, ymd, network.services, region, feedCovers, null, network.packages);
    if (plan.status !== "ready") continue;
    const { version, timetableYmd } = plan;
    const matches = cachedCourseMatches(version, network.packages, timetableYmd);
    version.entries.forEach((entry, i) => {
      const match = matches[i];
      if (entry.vehicle !== code || entry.kind !== "COM" || !entry.course || match?.status !== "found") return;
      const leg = courseLeg(entry.course, match, { note: entry.note, front: courseFront(entry), connections: entry.connections });
      const first = leg.stops[0];
      const last = leg.stops.at(-1);
      if (!first || !last) return;
      out.push({ service, versionId: version.id, entry, leg, tripId: match.trip.id, departure: first.departure, arrival: last.arrival });
    });
  }
  return out.sort((a, b) => a.departure - b.departure);
}

/** The courses still to drive from `nowSec`: the one under way (arrival not passed) and the ones after. */
export function vehicleCoursesFrom(courses: readonly VehicleCourse[], nowSec: number): VehicleCourse[] {
  return courses.filter((c) => c.arrival >= nowSec);
}

/** What Ève says on loading a code: the next course, its line and where it goes. */
export function vehicleSentence(code: string, next: VehicleCourse | undefined): string {
  if (!next) return `Je ne trouve plus de course pour le véhicule ${code} aujourd'hui.`;
  const first = next.leg.stops[0];
  const line = next.leg.route ? `ligne ${next.leg.route.shortName}, ` : "";
  return `Véhicule ${code}, service ${next.service}. Attention, maintenant tu fais la course ${next.leg.course}, ${line}direction ${next.leg.headsign}${
    first ? `, départ à ${formatClock(first.departure)}` : ""
  }.`;
}

/** Sheet time "HH:MM" to seconds, for sorting entries without a found course. */
export function entrySeconds(entry: DutyEntry): number {
  return parseServiceTime(entry.start);
}

/**
 * For each TEC trip of `ymd` that a sheet of the depot drives, the services
 * whose version of the day has it ("201", "203"…). The courses of the
 * driver's own depot, as the scanned binders give them: what keeps the
 * Florzé buses and the other depots' courses out of the list.
 */
export function depotTripServices(
  versions: readonly DutyVersion[],
  ymd: string,
  network: { readonly services: readonly Service[]; readonly packages: readonly LinePackage[] },
  region: string,
  feedCovers: boolean,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const service of dutyServices(versions)) {
    const plan = planDutyDay(versions, service, ymd, network.services, region, feedCovers, null, network.packages);
    if (plan.status !== "ready") continue;
    for (const match of cachedCourseMatches(plan.version, network.packages, plan.timetableYmd)) {
      if (match?.status !== "found") continue;
      const list = out.get(match.trip.id) ?? [];
      if (!list.includes(service)) out.set(match.trip.id, [...list, service]);
    }
  }
  return out;
}

/** The next day from `fromYmd` (included) on which the code drives a course, within `days`, or null. */
export function nextVehicleDay(
  versions: readonly DutyVersion[],
  code: string,
  fromYmd: string,
  network: { readonly services: readonly Service[]; readonly packages: readonly LinePackage[] },
  region: string,
  covers: (ymd: string) => boolean,
  days: number = 21,
): { readonly ymd: string; readonly courses: VehicleCourse[] } | null {
  const d = new Date(Date.UTC(+fromYmd.slice(0, 4), +fromYmd.slice(4, 6) - 1, +fromYmd.slice(6, 8)));
  for (let i = 0; i < days; i++) {
    const ymd = `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
    if (covers(ymd)) {
      const courses = vehicleCourses(versions, code, ymd, network, region, true);
      if (courses.length > 0) return { ymd, courses };
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return null;
}
