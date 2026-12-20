/**
 * "Rouler autre chose": any TEC course of the day, outside the driver's duty
 * sheet. Used when the depot hands the driver another service at the last
 * minute, or a single course to cover: the driver picks a line, then a
 * departure, and is guided on that course (and, if asked, on what the same bus
 * does next in the TEC vehicle roster).
 *
 * Everything here comes from the TEC timetable as published: no time, stop or
 * platform is guessed.
 */
import { tripsOn, type LinePackage, type Trip } from "./network.ts";
import { displayStopName } from "./pronunciation.ts";

/** One departure of the day, with what the driver needs to recognise it. */
export interface FreeDeparture {
  readonly pkg: LinePackage;
  readonly trip: Trip;
  /** First departure, seconds since midnight of the service day. */
  readonly departure: number;
  /** Last arrival, seconds since midnight of the service day. */
  readonly arrival: number;
  /** Localities driven through, in order, without the origin's and terminus's ("Remouchamps", "Banneux"…). */
  readonly through: readonly string[];
  /**
   * Localities of `through` that other courses with the same origin and
   * terminus skip: what tells two variants apart ("Lincé" against "Ninane").
   */
  readonly via: readonly string[];
}

/** The locality of a stop name as shown: "LIEGE Gare des Guillemins - Quai D" → "Liège". */
export function stopLocality(name: string): string {
  return displayStopName(name).split(",")[0]?.trim() ?? name;
}

/** Distinct localities in driving order, the first and last ones left out. */
export function localitiesThrough(names: readonly string[]): string[] {
  const all: string[] = [];
  for (const n of names) {
    const l = stopLocality(n);
    if (all.at(-1) !== l) all.push(l);
  }
  const origin = all[0];
  const terminus = all.at(-1);
  const out: string[] = [];
  for (const l of all.slice(1, -1)) if (l !== origin && l !== terminus && !out.includes(l)) out.push(l);
  return out;
}

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** The places the driver can type to find a course: every stop name and locality, accent-free. */
function searchText(d: FreeDeparture): string {
  const names = d.trip.times.map((t) => `${t.stop.name} ${displayStopName(t.stop.name)}`);
  return fold(`${freeCourseName(d)} ${d.trip.headsign} ${names.join(" ")}`);
}

/**
 * Departures of the day on the given lines, in time order, from `fromSec`
 * (a course that left up to `graceS` earlier is kept: the bus may be late, or
 * the driver takes it over on the way). `query` keeps the courses that pass a
 * stop or locality matching every typed word ("guillemins banneux").
 */
export function freeDepartures(
  packages: readonly LinePackage[],
  ymd: string,
  options: { readonly fromSec?: number; readonly graceS?: number; readonly routeIds?: readonly string[] | undefined; readonly query?: string } = {},
): FreeDeparture[] {
  const { fromSec = 0, graceS = 15 * 60, routeIds, query = "" } = options;
  const words = fold(query).split(/\s+/).filter((w) => w.length > 0);
  const out: FreeDeparture[] = [];
  for (const pkg of packages) {
    if (routeIds && routeIds.length > 0 && !routeIds.includes(pkg.route.id)) continue;
    const trips = tripsOn(pkg, ymd);
    // Variants: courses from the same origin to the same terminus, compared by the places they pass.
    const byEnds = new Map<string, string[][]>();
    const rows = trips.flatMap((trip) => {
      const first = trip.times[0];
      const last = trip.times.at(-1);
      if (!first || !last) return [];
      const through = localitiesThrough(trip.times.map((t) => t.stop.name));
      const ends = `${trip.direction}|${stopLocality(first.stop.name)}|${stopLocality(last.stop.name)}`;
      byEnds.set(ends, [...(byEnds.get(ends) ?? []), through]);
      return [{ trip, first, last, through, ends }];
    });
    for (const r of rows) {
      if (r.first.departure < fromSec - graceS) continue;
      const siblings = byEnds.get(r.ends) ?? [];
      const via = r.through.filter((l) => siblings.some((s) => !s.includes(l)));
      const d: FreeDeparture = { pkg, trip: r.trip, departure: r.first.departure, arrival: r.last.arrival, through: r.through, via };
      if (words.length > 0) {
        const text = searchText(d);
        if (!words.every((w) => text.includes(w))) continue;
      }
      out.push(d);
    }
  }
  return out.sort((a, b) => a.departure - b.departure || a.pkg.route.short_name.localeCompare(b.pkg.route.short_name));
}

/**
 * What the same bus does next the same day, after `after`, on the lines
 * Copibus knows (TEC block = one vehicle, not one driver: the driver checks it
 * against what the depot told them). A gap longer than `maxGapS` ends the chain.
 */
export function busFollowing(
  packages: readonly LinePackage[],
  ymd: string,
  after: FreeDeparture,
  maxGapS: number = 2 * 3600,
): FreeDeparture[] {
  if (!after.trip.block) return [];
  const same = freeDepartures(packages, ymd, { fromSec: after.arrival, graceS: 0 }).filter(
    (d) => d.trip.block === after.trip.block && d.trip.id !== after.trip.id && d.departure >= after.arrival,
  );
  const chain: FreeDeparture[] = [];
  let end = after.arrival;
  for (const d of same) {
    if (d.departure - end > maxGapS) break;
    chain.push(d);
    end = d.arrival;
  }
  return chain;
}

/** "64-3" when the feed numbers the course, else the line alone. */
export function freeCourseName(d: FreeDeparture): string {
  return d.trip.shortName ? `${d.pkg.route.short_name}-${d.trip.shortName}` : d.pkg.route.short_name;
}

/** What the bus front says, as the driver reads it: "Liège Guillemins via Banneux". */
export function freeDestination(d: FreeDeparture): string {
  const last = d.trip.times.at(-1);
  const dest = displayStopName(last ? last.stop.name : d.trip.headsign).replace(/, quai \w+$/u, "");
  return d.via.length > 0 ? `${dest} via ${d.via.join(", ")}` : dest;
}
