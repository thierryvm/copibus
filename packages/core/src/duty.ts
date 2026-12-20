/**
 * Duty engine: which version of a driver's service applies on a given date.
 *
 * A service number (e.g. "203") has several versions that differ by weekday
 * and by school period: the Tuesday and Wednesday versions can use a
 * different number of buses and end at different times. Picking the wrong one
 * sends the driver to the wrong place, so this module never guesses: when the
 * day code is unknown, or when zero or several versions match, it says so and
 * lets the app raise an alert.
 */
import { findCourseTrip } from "./course.ts";
import { serviceRunsOn, type LinePackage, type Service } from "./network.ts";
import { parseServiceTime } from "./time.ts";
import { isoWeekdayOfYmd, type IsoWeekday } from "./serviceMask.ts";

/** Day codes used in TEC service ids and on the depot's service sheets. */
export const DAY_CODES = ["N3", "ME", "VA", "SA", "DI", "FE"] as const;
export type DayCode = (typeof DAY_CODES)[number];

const KNOWN_CODES: ReadonlySet<string> = new Set(DAY_CODES);

/** Sub-network running alone on special days (24, 26 and 31 December). */
const SPECIAL_NETWORK = "SP";

const TEC_ID = /^gc:tec:([A-Z])_PA_[^_]+_([A-Z]{2})_([A-Z0-9]{2})-/;
const TEC_REGION = /^gc:tec:([A-Z])_/;

export interface TecServiceId {
  /** TEC operating region, "L" for Liège-Verviers. */
  readonly region: string;
  /** Sub-network: "LG" for the regular timetable, "SP" for special days. */
  readonly network: string;
  /** Day code, month variants (-11, -12, …) ignored. */
  readonly code: string;
}

/** Reads the region, sub-network and day code from a TEC GTFS service_id. */
export function parseTecServiceId(id: string): TecServiceId | null {
  const match = TEC_ID.exec(id);
  const [, region, network, code] = match ?? [];
  if (region === undefined || network === undefined || code === undefined) return null;
  return { region, network, code };
}

export type DayCodeResult =
  | { readonly status: "known"; readonly code: DayCode; readonly special: boolean }
  | { readonly status: "unknown"; readonly reason: "no-service" | "conflict" | "unrecognised" };

/**
 * The day code of a date, derived from the services the TEC feed runs that day
 * in the given region. Unknown when nothing runs, when an active service has a
 * name this module does not understand, or when active services disagree.
 */
export function dayCodeOn(services: readonly Service[], ymd: string, region: string): DayCodeResult {
  isoWeekdayOfYmd(ymd); // validates the date, throws RangeError
  const kinds = new Map<string, TecServiceId>();
  for (const service of services) {
    if (TEC_REGION.exec(service.id)?.[1] !== region) continue;
    if (!serviceRunsOn(service, ymd)) continue;
    const parsed = parseTecServiceId(service.id);
    if (!parsed || !KNOWN_CODES.has(parsed.code)) {
      return { status: "unknown", reason: "unrecognised" };
    }
    kinds.set(`${parsed.network}_${parsed.code}`, parsed);
  }
  if (kinds.size > 1) return { status: "unknown", reason: "conflict" };
  const [only] = [...kinds.values()];
  if (only === undefined) return { status: "unknown", reason: "no-service" };
  return { status: "known", code: only.code as DayCode, special: only.network === SPECIAL_NETWORK };
}

/** One line of a service sheet. */
export interface DutyEntry {
  /** Clock time "HH:MM", may exceed 24:00 after midnight. */
  readonly start: string;
  /** COM: in service with passengers; HLP: empty run; break; end of the day. */
  readonly kind: "COM" | "HLP" | "break" | "end" | "other";
  readonly place: string;
  /** Vehicle number, null when the line names none. */
  readonly vehicle: string | null;
  /** Internal line code as printed on the sheet. */
  readonly line?: string;
  /** Course "L-N": route_short_name and trip_short_name. */
  readonly course?: string;
  /** What the sheet or the driver adds: a precise pole, a yard entrance, a detour. */
  readonly note?: string;
  /** Destination film number from the sheet's Observ column, e.g. "408" (see films.ts). */
  readonly film?: string;
  /** Route mention written on the sheet, e.g. "Banneux" for "via Banneux". */
  readonly via?: string;
  /** Connections the sheet asks the driver to give or wait for during this course. */
  readonly connections?: readonly Connection[];
}

/** A connection printed under a service sheet: another bus to meet at a stop of the course. */
export interface Connection {
  /** "HH:MM": when this course is at the stop (its timetable time there). */
  readonly at: string;
  /** The stop as the sheet names it, e.g. "Aywaille gare". */
  readonly stop: string;
  /** Public line number of the other bus. */
  readonly line: string;
  /** Its trip number in that line ("voyage"), when the sheet gives it. */
  readonly trip?: string;
  /** "HH:MM": when the other bus leaves (or arrives, for one coming in), when the sheet gives it. */
  readonly time?: string;
  /** Where it goes, or where it comes from. */
  readonly toward?: string;
  readonly from?: string;
  /**
   * Who waits for whom, when the sheet says it: "driver" when this bus holds for
   * the other one (its passengers come to us), "other" when the other bus holds
   * for ours. Left out, it is read from `from` / `toward` (see connectionRole).
   */
  readonly waits?: "driver" | "other";
}

/**
 * The operator's depots in the region. Banneux is the default when a version
 * names none. Only Banneux and Sprimont have services so far.
 */
export const DEPOTS = ["Banneux", "Sprimont", "Comblain", "Flemalle"] as const;
export type Depot = (typeof DEPOTS)[number];

export interface DutyVersion {
  readonly id: string;
  /** Service number, e.g. "203". */
  readonly service: string;
  /** Weekdays from the sheet's day mask. */
  readonly days: readonly IsoWeekday[];
  readonly dayCode: DayCode;
  /** Set when the version was read for one exact date only (YYYYMMDD). */
  readonly date?: string;
  readonly validFrom?: string;
  readonly validTo?: string;
  /**
   * Depot the sheet starts and ends the day at, when it is not Banneux. Some
   * sheets send the bus out of the Sprimont (Florzé) depot instead.
   */
  readonly depot?: Depot;
  /**
   * Depot whose catalogue the version belongs to (Banneux when absent): service
   * 201 of Banneux and service 201 of another depot are different services.
   * Shared between colleagues later, a driver sees his own depot's catalogue
   * and adds only what is missing.
   */
  readonly home?: Depot;
  /**
   * Working time of the day, "HH:MM": the sheet's « Temps de travail », which
   * Mon planning shows as TTE. Unpaid waits are left out; each wait at a
   * terminus counts 15 minutes.
   */
  readonly workTime?: string;
  /**
   * Mon planning's TD, "HH:MM": the working time plus the parking premium
   * (« prime de stationnement »), when the sheet or the planning gives it.
   */
  readonly dutyTime?: string;
  readonly entries: readonly DutyEntry[];
}

export type DutySelection =
  | { readonly status: "found"; readonly version: DutyVersion }
  | {
      readonly status: "no-version";
      readonly reason: "unknown-service" | "special-day" | "no-match";
      readonly dayCode: DayCode;
    }
  | { readonly status: "ambiguous"; readonly candidates: readonly DutyVersion[] }
  | { readonly status: "day-unknown"; readonly reason: "no-service" | "conflict" | "unrecognised" };

/**
 * Picks the version of a service that applies on a date. A version read for
 * that exact date wins. On a special day nothing else is used. Otherwise the
 * version must list the weekday, carry the same day code and be valid on the
 * date; anything but exactly one match is reported, never resolved by guessing.
 */
export function selectDutyVersion(
  versions: readonly DutyVersion[],
  service: string,
  ymd: string,
  day: DayCodeResult,
): DutySelection {
  if (day.status === "unknown") return { status: "day-unknown", reason: day.reason };
  const weekday = isoWeekdayOfYmd(ymd);
  const own = versions.filter((v) => v.service === service);
  if (own.length === 0) return { status: "no-version", reason: "unknown-service", dayCode: day.code };

  const exact = own.filter((v) => v.date === ymd);
  const [onlyExact] = exact;
  if (exact.length > 1) return { status: "ambiguous", candidates: exact };
  if (onlyExact) return { status: "found", version: onlyExact };

  if (day.special) return { status: "no-version", reason: "special-day", dayCode: day.code };

  const matches = own.filter(
    (v) =>
      v.date === undefined &&
      v.dayCode === day.code &&
      v.days.includes(weekday) &&
      (v.validFrom === undefined || v.validFrom <= ymd) &&
      (v.validTo === undefined || ymd <= v.validTo),
  );
  const [onlyMatch] = matches;
  if (matches.length > 1) return { status: "ambiguous", candidates: matches };
  if (onlyMatch) return { status: "found", version: onlyMatch };
  return { status: "no-version", reason: "no-match", dayCode: day.code };
}

/**
 * The versions of a service that apply on a date, for showing that day's day
 * mask next to the service number. With a day code, the same rules as
 * `selectDutyVersion` (several when they are ambiguous). With an unresolved day
 * code, only a version read for that exact date. Without the feed, by exact
 * date first, then by weekday and validity. Never merges versions: each keeps
 * its own mask.
 */
export function serviceVersionsOn(
  versions: readonly DutyVersion[],
  service: string,
  ymd: string,
  day: DayCodeResult | null,
): readonly DutyVersion[] {
  if (day !== null && day.status === "known") {
    const r = selectDutyVersion(versions, service, ymd, day);
    if (r.status === "found") return [r.version];
    if (r.status === "ambiguous") return r.candidates;
    return [];
  }
  const own = versions.filter((v) => v.service === service);
  const exact = own.filter((v) => v.date === ymd);
  if (exact.length > 0) return exact;
  // The feed is loaded but the day code is unresolved: the weekday alone could
  // name a version that does not run that day, so show none.
  if (day !== null) return [];
  const weekday = isoWeekdayOfYmd(ymd);
  return own.filter(
    (v) =>
      v.date === undefined &&
      v.days.includes(weekday) &&
      (v.validFrom === undefined || v.validFrom <= ymd) &&
      (v.validTo === undefined || ymd <= v.validTo),
  );
}

function nextYmd(ymd: string): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + 1));
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}${mm}${dd}`;
}

/** Whether some version could apply on a date, by its date or weekday and validity; the day code is not checked. */
function mayWorkOn(versions: readonly DutyVersion[], ymd: string): boolean {
  const weekday = isoWeekdayOfYmd(ymd);
  return versions.some((v) =>
    v.date !== undefined
      ? v.date === ymd
      : v.days.includes(weekday) &&
        (v.validFrom === undefined || v.validFrom <= ymd) &&
        (v.validTo === undefined || ymd <= v.validTo),
  );
}

/**
 * The first date from `ymd` on (included) that some version could apply to,
 * looking at most `horizon` days ahead (`ymd + horizon` included); null when
 * none does. Used to open the
 * app on the next working day rather than on an empty Sunday.
 */
export function firstDutyDate(versions: readonly DutyVersion[], ymd: string, horizon = 14): string | null {
  let day = ymd;
  for (let i = 0; i <= horizon; i++) {
    if (mayWorkOn(versions, day)) return day;
    day = nextYmd(day);
  }
  return null;
}

/**
 * The service planned for a date: the one with the only version read for
 * that exact date. Null when no version is dated that day, or when several
 * are (two services, or one service read twice, which selectDutyVersion
 * reports as ambiguous): the driver then picks.
 */
export function plannedService(versions: readonly DutyVersion[], ymd: string): string | null {
  const dated = versions.filter((v) => v.date === ymd);
  return dated.length === 1 ? (dated[0]?.service ?? null) : null;
}

export interface VehicleChange {
  readonly index: number;
  readonly start: string;
  readonly vehicle: string;
  /** Vehicle driven before, null for the first bus of the day. */
  readonly previous: string | null;
}

/**
 * Lines where the driver takes a different bus (and the first bus of the day):
 * each one needs the green card moved. Lines without a vehicle keep the
 * current bus.
 */
export function vehicleChanges(entries: readonly DutyEntry[]): VehicleChange[] {
  const changes: VehicleChange[] = [];
  let current: string | null = null;
  entries.forEach((e, index) => {
    if (e.vehicle === null || e.vehicle === current) return;
    changes.push({ index, start: e.start, vehicle: e.vehicle, previous: current });
    current = e.vehicle;
  });
  return changes;
}

/** Whether a version applies on a date of the given day code, by the same rules as `selectDutyVersion`. */
export function versionFitsDay(version: DutyVersion, ymd: string, day: DayCodeResult): boolean {
  if (version.date !== undefined) return version.date === ymd;
  if (day.status !== "known" || day.special) return false;
  return (
    version.dayCode === day.code &&
    version.days.includes(isoWeekdayOfYmd(ymd)) &&
    (version.validFrom === undefined || version.validFrom <= ymd) &&
    (version.validTo === undefined || ymd <= version.validTo)
  );
}

function shiftYmdBy(ymd: string, days: number): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + days));
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}${mm}${dd}`;
}

/**
 * The date whose timetable a version runs on, for a driver who picked that
 * version by hand on `ymd`: `ymd` itself when the version fits it, otherwise
 * the closest date that fits (later dates first at equal distance), looking at
 * most `horizon` days either way. Null when no date in range fits: the courses
 * of the version cannot then be looked up in the TEC timetables.
 */
export function timetableDateFor(
  version: DutyVersion,
  services: readonly Service[],
  ymd: string,
  region: string,
  horizon = 42,
): string | null {
  for (let offset = 0; offset <= horizon; offset++) {
    for (const candidate of offset === 0 ? [ymd] : [shiftYmdBy(ymd, offset), shiftYmdBy(ymd, -offset)]) {
      if (versionFitsDay(version, candidate, dayCodeOn(services, candidate, region))) return candidate;
    }
  }
  return null;
}

/**
 * True when every course of the version runs on `ymd` in the TEC timetables,
 * leaving at the very minute its sheet says. A version without courses never
 * qualifies: there is nothing to check it against.
 */
export function coursesRunAsSheet(version: DutyVersion, packages: readonly LinePackage[], ymd: string): boolean {
  const courses = version.entries.filter((e) => e.kind === "COM" && e.course !== undefined);
  if (courses.length === 0) return false;
  return courses.every((e) => {
    let start: number;
    try {
      start = parseServiceTime(e.start);
    } catch {
      return false;
    }
    const match = findCourseTrip(packages, e.course ?? "", ymd, start);
    const departure = match.status === "found" ? match.trip.times[0]?.departure : undefined;
    return departure !== undefined && Math.floor(departure / 60) === Math.floor(start / 60);
  });
}

/** What the day screen can show for one service on one date. */
export type DutyPlan =
  | {
      readonly status: "ready";
      readonly version: DutyVersion;
      readonly timetableYmd: string;
      /** A TEC special day (24, 26, 31 December) where the regular sheet is used because every course is identical. */
      readonly specialDay?: true;
    }
  | { readonly status: "out-of-range" }
  | { readonly status: "unselected"; readonly selection: Exclude<DutySelection, { status: "found" }> }
  | { readonly status: "no-timetable"; readonly version: DutyVersion };

/**
 * Resolves the version shown for `service` on `ymd` and the date whose TEC
 * timetable gives its courses. A version picked by hand (`pickedId`) is tried
 * first, even outside the loaded timetables, since a date of the same kind may
 * still be inside them. Without one, a date the timetables do not cover is
 * reported as such before any version is chosen.
 */
export function planDutyDay(
  versions: readonly DutyVersion[],
  service: string,
  ymd: string,
  services: readonly Service[],
  region: string,
  feedCovers: boolean,
  pickedId: string | null,
  /** With the line packages, a TEC special day may use the regular sheet when all its courses are identical. */
  packages?: readonly LinePackage[],
): DutyPlan {
  const picked = pickedId === null ? undefined : versions.find((v) => v.service === service && v.id === pickedId);
  if (picked) {
    const timetableYmd = timetableDateFor(picked, services, ymd, region);
    if (timetableYmd !== null) return { status: "ready", version: picked, timetableYmd };
    return feedCovers ? { status: "no-timetable", version: picked } : { status: "out-of-range" };
  }
  if (!feedCovers) return { status: "out-of-range" };
  const day = dayCodeOn(services, ymd, region);
  const selection = selectDutyVersion(versions, service, ymd, day);
  if (selection.status !== "found") {
    // Thierry's rule (15/12): on a special day, the sheet of the same day type
    // holds only when the TEC runs each of its courses at the same minute.
    if (packages && day.status === "known" && day.special && selection.status === "no-version" && selection.reason === "special-day") {
      const regular = selectDutyVersion(versions, service, ymd, { ...day, special: false });
      if (regular.status === "found" && coursesRunAsSheet(regular.version, packages, ymd)) {
        return { status: "ready", version: regular.version, timetableYmd: ymd, specialDay: true };
      }
    }
    return { status: "unselected", selection };
  }
  const timetableYmd = timetableDateFor(selection.version, services, ymd, region);
  return timetableYmd === null
    ? { status: "no-timetable", version: selection.version }
    : { status: "ready", version: selection.version, timetableYmd };
}

/** The depot a version starts from: the one it names, Banneux otherwise. */
export function versionDepot(version: DutyVersion): Depot {
  return version.depot ?? "Banneux";
}

/** The depot whose catalogue holds the version (Banneux when the file names none). */
export function versionHome(version: DutyVersion): Depot {
  return version.home ?? "Banneux";
}

/** The catalogue of one depot: the services a driver of that depot can be given. */
export function catalogueOf(versions: readonly DutyVersion[], home: Depot): DutyVersion[] {
  return versions.filter((v) => versionHome(v) === home);
}

/**
 * True when `selectDutyVersion` could pick both versions for one date: same
 * service and either the same exact date, or (both undated) the same day code,
 * a shared weekday and overlapping validity. The depot is not looked at.
 */
export function versionsCollide(a: DutyVersion, b: DutyVersion): boolean {
  if (a.service !== b.service) return false;
  if (a.date !== undefined || b.date !== undefined) return a.date === b.date;
  return (
    a.dayCode === b.dayCode &&
    a.days.some((d) => b.days.includes(d)) &&
    (a.validFrom ?? "") <= (b.validTo ?? "99999999") &&
    (b.validFrom ?? "") <= (a.validTo ?? "99999999")
  );
}

/**
 * The versions a driver starting from `depot` uses. A version of another depot
 * is dropped when one of the chosen depot could apply on the same date (the
 * sheet printed for each depot); otherwise it is kept, so the driver still sees
 * that day, with the depot the sheet names.
 */
export function versionsForDepot(versions: readonly DutyVersion[], depot: Depot): DutyVersion[] {
  const mine = versions.filter((v) => versionDepot(v) === depot);
  return versions.filter((v) => versionDepot(v) === depot || !mine.some((m) => versionsCollide(m, v)));
}
