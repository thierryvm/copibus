/**
 * Line packages built from the TEC GTFS by tools/gtfs/build_network.py.
 *
 * Dates are GTFS service dates written "YYYYMMDD". A service date is a
 * calendar day in Belgian local time; trips may run past midnight (times
 * above 24:00:00) and still belong to the day they started on.
 */
import { isoWeekdayOfYmd, type IsoWeekday } from "./serviceMask.ts";

export const LINE_PACKAGE_FORMAT = "copibus-line-package/2";

export interface Source {
  readonly operator: string;
  readonly attribution: string;
  readonly portal_url: string;
  readonly licence: string;
  readonly licence_url: string;
  readonly modified: string;
  readonly feed_version: string;
  readonly feed_start: string;
  readonly feed_end: string;
}

export interface Route {
  readonly id: string;
  readonly short_name: string;
  readonly long_name: string;
  readonly color: string;
  readonly text_color: string;
}

export interface Stop {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly quai: string | null;
  readonly parent: string | null;
  readonly parent_name: string | null;
}

export interface Pattern {
  readonly dir: number;
  readonly stops: readonly string[];
  readonly dist_m: readonly number[];
  /** Encoded polyline (precision 5) of the path driven. */
  readonly shape: string;
}

/** Offset from the trip start, in seconds: arrival, or [arrival, dwell]. */
export type ProfileEntry = number | readonly [number, number];

export interface Service {
  readonly id: string;
  /** Seven "0"/"1" characters, Monday to Sunday; null when only dates apply. */
  readonly days: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly add: readonly string[];
  readonly remove: readonly string[];
}

/** [pattern, profile, start_s, service, headsign, block_id, trip_id, short_name] */
export type TripRow = readonly [number, number, number, number, number, string, string, string | null];

export interface LinePackage {
  readonly format: typeof LINE_PACKAGE_FORMAT;
  readonly source: Source;
  readonly route: Route;
  readonly stops: readonly Stop[];
  readonly patterns: readonly Pattern[];
  readonly time_profiles: readonly (readonly ProfileEntry[])[];
  readonly headsigns: readonly string[];
  readonly services: readonly Service[];
  readonly trips_columns: readonly string[];
  readonly trips: readonly TripRow[];
}

export interface NetworkIndexEntry {
  readonly route_id: string;
  readonly short_name: string;
  readonly long_name: string;
  readonly color: string;
  readonly text_color: string;
  readonly file: string;
}

export interface NetworkIndex {
  readonly format: typeof LINE_PACKAGE_FORMAT;
  readonly source: Source;
  readonly lines: readonly NetworkIndexEntry[];
  /** Lines only met at connections (the colleagues'): never offered to drive, never used for the day code. */
  readonly partners?: readonly NetworkIndexEntry[];
  /** Other lines of the area, only to tell a colleague where their connection is: loaded when asked, not with the day. */
  readonly neighbours?: readonly NetworkIndexEntry[];
}

const TRIP_COLUMNS = ["pattern", "profile", "start_s", "service", "headsign", "block_id", "trip_id", "short_name"];
const YMD = /^\d{8}$/;
const DAYS = /^[01]{7}$/;

function fail(what: string): never {
  throw new TypeError(`Invalid line package: ${what}`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const HEX_COLOR = /^[0-9A-Fa-f]{6}$/;
const SOURCE_TEXT = [
  "operator",
  "attribution",
  "portal_url",
  "licence",
  "licence_url",
  "modified",
  "feed_version",
  "feed_start",
  "feed_end",
] as const;

function isIndex(v: unknown): v is number {
  return Number.isInteger(v) && (v as number) >= 0;
}

function isProfileEntry(v: unknown): boolean {
  if (isIndex(v)) return true;
  return Array.isArray(v) && v.length === 2 && isIndex(v[0]) && isIndex(v[1]);
}

/** Text fields shown on screen, and colours that end up in a style attribute. */
function checkLabels(v: Record<string, unknown>, what: string): void {
  if (typeof v.short_name !== "string" || typeof v.long_name !== "string") fail(`${what} names`);
  for (const key of ["color", "text_color"] as const) {
    const c = v[key];
    if (typeof c !== "string" || !HEX_COLOR.test(c)) fail(`${what} ${key}`);
  }
}

function checkSource(source: unknown): void {
  if (!isObject(source)) fail("source");
  for (const key of SOURCE_TEXT) if (typeof source[key] !== "string") fail(`source ${key}`);
  if (!YMD.test(source.feed_start as string) || !YMD.test(source.feed_end as string)) fail("source feed range");
}

/**
 * Checks the shape a downloaded package must have before the app trusts it.
 * Every index used by a trip must point at an existing entry, so later
 * lookups cannot silently read undefined.
 */
export function parseLinePackage(json: unknown): LinePackage {
  if (!isObject(json)) fail("not an object");
  if (json.format !== LINE_PACKAGE_FORMAT) fail(`unknown format ${String(json.format)}`);
  const { route, stops, patterns, time_profiles, headsigns, services, trips_columns, trips } = json;
  checkSource(json.source);
  if (!isObject(route) || typeof route.id !== "string") fail("route");
  checkLabels(route, "route");
  if (!Array.isArray(stops) || !Array.isArray(patterns) || !Array.isArray(time_profiles)) fail("tables");
  if (!Array.isArray(headsigns) || !Array.isArray(services) || !Array.isArray(trips)) fail("tables");
  if (JSON.stringify(trips_columns) !== JSON.stringify(TRIP_COLUMNS)) fail("trips_columns");
  for (const h of headsigns) if (typeof h !== "string") fail("headsign");

  const stopIds = new Set<string>();
  for (const s of stops) {
    if (!isObject(s) || typeof s.id !== "string" || typeof s.name !== "string") fail("stop");
    if (typeof s.lat !== "number" || typeof s.lon !== "number") fail(`stop ${s.id} position`);
    if (s.quai !== null && typeof s.quai !== "string") fail(`stop ${s.id} quai`);
    stopIds.add(s.id);
  }
  for (const p of patterns) {
    if (!isObject(p) || !Array.isArray(p.stops) || !Array.isArray(p.dist_m) || typeof p.shape !== "string") {
      fail("pattern");
    }
    if (!isIndex(p.dir)) fail("pattern direction");
    if (p.stops.length === 0) fail("empty pattern");
    if (p.stops.length !== p.dist_m.length) fail("pattern stops and distances differ");
    for (const id of p.stops) if (typeof id !== "string" || !stopIds.has(id)) fail(`unknown stop ${String(id)}`);
    for (const d of p.dist_m) if (typeof d !== "number" || !Number.isFinite(d)) fail("pattern distance");
  }
  for (const prof of time_profiles) {
    if (!Array.isArray(prof) || !prof.every(isProfileEntry)) fail("time profile entry");
  }
  for (const s of services) {
    if (!isObject(s) || typeof s.id !== "string") fail("service");
    if (s.days !== null && (typeof s.days !== "string" || !DAYS.test(s.days))) fail(`service days ${s.id}`);
    for (const d of [s.start, s.end]) if (d !== null && (typeof d !== "string" || !YMD.test(d))) fail("service range");
    if (!Array.isArray(s.add) || !Array.isArray(s.remove)) fail("service dates");
    for (const d of [...s.add, ...s.remove]) if (typeof d !== "string" || !YMD.test(d)) fail("service date");
  }
  for (const t of trips) {
    if (!Array.isArray(t) || t.length !== TRIP_COLUMNS.length) fail("trip row");
    const [pattern, profile, start, service, headsign, block, id, shortName] = t as unknown[];
    if (typeof block !== "string" || typeof id !== "string") fail("trip ids");
    if (shortName !== null && (typeof shortName !== "string" || shortName === "")) fail(`trip ${id} short_name`);
    if (!isIndex(pattern) || !isIndex(profile) || !isIndex(service) || !isIndex(headsign)) {
      fail(`trip ${id} indexes`);
    }
    const p = patterns[pattern] as { stops: unknown[] } | undefined;
    const prof = time_profiles[profile] as unknown[] | undefined;
    if (!p || !prof || prof.length !== p.stops.length) fail(`trip ${id} profile`);
    if (!isIndex(start)) fail(`trip ${id} start`);
    if (services[service] === undefined || headsigns[headsign] === undefined) fail(`trip ${id} references`);
  }
  return json as unknown as LinePackage;
}

const LINE_FILE = /^lines\/[A-Za-z0-9_.-]+\.json$/;

/**
 * Checks the network index. Line files must be plain relative names under
 * lines/, so a tampered index cannot point the app at another origin.
 */
export function parseNetworkIndex(json: unknown): NetworkIndex {
  if (!isObject(json)) fail("index is not an object");
  if (json.format !== LINE_PACKAGE_FORMAT) fail(`unknown format ${String(json.format)}`);
  const { source, lines, partners = [], neighbours = [] } = json;
  checkSource(source);
  if (!Array.isArray(lines) || lines.length === 0) fail("index lines");
  if (!Array.isArray(partners)) fail("index partners");
  if (!Array.isArray(neighbours)) fail("index neighbours");
  for (const l of [...(lines as unknown[]), ...(partners as unknown[]), ...(neighbours as unknown[])]) {
    if (!isObject(l) || typeof l.route_id !== "string") fail("index line");
    checkLabels(l, "index line");
    if (typeof l.file !== "string" || !LINE_FILE.test(l.file) || l.file.includes("..")) {
      fail(`index file ${String(l.file)}`);
    }
  }
  return json as unknown as NetworkIndex;
}

/** "YYYYMMDD" of a Date, read in the device's local time. */
export function toServiceDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

/** ISO weekday of a "YYYYMMDD" service date (calendar arithmetic, no time zone). */
export function weekdayOf(ymd: string): IsoWeekday {
  return isoWeekdayOfYmd(ymd);
}

/**
 * GTFS rules: a removed date never runs, an added date always runs,
 * otherwise the weekly pattern applies inside [start, end].
 */
export function serviceRunsOn(service: Service, ymd: string): boolean {
  const weekday = weekdayOf(ymd);
  if (service.remove.includes(ymd)) return false;
  if (service.add.includes(ymd)) return true;
  if (service.days === null || service.start === null || service.end === null) return false;
  if (ymd < service.start || ymd > service.end) return false;
  return service.days[weekday - 1] === "1";
}

/** True when the date lies inside the published timetable. */
export function feedCovers(source: Source, ymd: string): boolean {
  return ymd >= source.feed_start && ymd <= source.feed_end;
}

export interface StopTime {
  readonly stop: Stop;
  /** Seconds after the service day's midnight; may exceed 86 400. */
  readonly arrival: number;
  readonly departure: number;
  readonly dist_m: number;
}

export interface Trip {
  readonly id: string;
  readonly block: string;
  /** GTFS trip_short_name: the course number printed on service sheets, null when the feed has none. */
  readonly shortName: string | null;
  readonly direction: number;
  readonly headsign: string;
  readonly service: string;
  readonly pattern: number;
  readonly times: readonly StopTime[];
}

/** Reads a value parseLinePackage guaranteed; a miss means the package was not validated. */
function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new RangeError(`Line package lookup failed: ${what}`);
  return value;
}

function expandTrip(pkg: LinePackage, stopsById: ReadonlyMap<string, Stop>, row: TripRow): Trip {
  const [patternIdx, profileIdx, start, serviceIdx, headsignIdx, block, id, shortName] = row;
  const pattern = must(pkg.patterns[patternIdx], `trip ${id} pattern`);
  const profile = must(pkg.time_profiles[profileIdx], `trip ${id} profile`);
  const times = pattern.stops.map((stopId, i): StopTime => {
    const entry = must(profile[i], `trip ${id} profile entry ${i}`);
    const [offset, dwell] = typeof entry === "number" ? [entry, 0] : entry;
    return {
      stop: must(stopsById.get(stopId), `stop ${stopId}`),
      arrival: start + offset,
      departure: start + offset + dwell,
      dist_m: must(pattern.dist_m[i], `trip ${id} distance ${i}`),
    };
  });
  return {
    id,
    block,
    shortName,
    direction: pattern.dir,
    headsign: must(pkg.headsigns[headsignIdx], `trip ${id} headsign`),
    service: must(pkg.services[serviceIdx], `trip ${id} service`).id,
    pattern: patternIdx,
    times,
  };
}

function firstDeparture(trip: Trip): number {
  return must(trip.times[0], `trip ${trip.id} has no stops`).departure;
}

/** Trips of the package running on a service date, sorted by first departure. */
export function tripsOn(pkg: LinePackage, ymd: string): Trip[] {
  const running = pkg.services.map((s) => serviceRunsOn(s, ymd));
  const stopsById = new Map(pkg.stops.map((s) => [s.id, s]));
  return pkg.trips
    .filter((row) => running[row[3]])
    .map((row) => expandTrip(pkg, stopsById, row))
    .sort((a, b) => firstDeparture(a) - firstDeparture(b));
}

/** The service date before `ymd` (YYYYMMDD), across month and year ends. */
export function previousServiceDate(ymd: string): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) - 1));
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${d.getUTCFullYear()}${mm}${dd}`;
}

/** Seconds in a service day; GTFS times past this belong to the night after. */
export const DAY_SECONDS = 86_400;

function lastDeparture(trip: Trip): number {
  return must(trip.times.at(-1), `trip ${trip.id} has no stops`).departure;
}

/**
 * Trips of the previous service day that still run after midnight, in the
 * early hours of `ymd`. Their times stay relative to the previous day
 * (86 400 and above), as GTFS writes them.
 */
export function afterMidnightTrips(pkg: LinePackage, ymd: string): Trip[] {
  return tripsOn(pkg, previousServiceDate(ymd)).filter((t) => lastDeparture(t) >= DAY_SECONDS);
}

/** Decodes a Google encoded polyline into [lat, lon] pairs. */
export function decodePolyline(encoded: string, precision = 5): [number, number][] {
  const factor = 10 ** precision;
  const points: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  const next = (): number => {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      if (index >= encoded.length) throw new RangeError("Truncated polyline");
      byte = encoded.charCodeAt(index++) - 63;
      if (byte < 0 || byte > 63) throw new RangeError("Invalid polyline character");
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < encoded.length) {
    lat += next();
    lon += next();
    points.push([lat / factor, lon / factor]);
  }
  return points;
}
