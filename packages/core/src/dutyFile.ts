/**
 * Duty file: the driver's service versions as stored on the device.
 *
 * The file is imported by the driver (later produced by the on-device OCR of
 * the service sheet). It decides where the driver must be and when, so it is
 * validated strictly: unknown fields, out-of-order times, a missing end of
 * service or a date that contradicts the day mask reject the whole file
 * instead of being silently fixed.
 */
import { findFilm } from "./films.ts";
import { DAY_CODES, DEPOTS, type Connection, type DayCode, type Depot, type DutyEntry, type DutyVersion } from "./duty.ts";
import { isoWeekdayOfYmd, type IsoWeekday } from "./serviceMask.ts";

export const DUTY_FILE_FORMAT = "copibus-duties/1";

const MAX_VERSIONS = 500;
const MAX_ENTRIES = 300;
const KINDS: ReadonlySet<string> = new Set<DutyEntry["kind"]>(["COM", "HLP", "break", "end", "other"]);
const CODES: ReadonlySet<string> = new Set(DAY_CODES);
const VERSION_KEYS: ReadonlySet<string> = new Set(["id", "service", "days", "dayCode", "date", "validFrom", "validTo", "depot", "home", "workTime", "dutyTime", "entries"]);
const ENTRY_KEYS: ReadonlySet<string> = new Set(["start", "kind", "place", "vehicle", "line", "course", "note", "film", "via", "connections"]);

const SERVICE = /^[0-9A-Za-z]{1,8}$/;
const CLOCK = /^(\d{1,2}):([0-5]\d)$/;
const VEHICLE = /^[0-9A-Za-z]{1,10}$/;
const COURSE = /^[0-9A-Za-z]{1,8}-\d{1,6}$/;
const FILM = /^\d{1,3}$/;
const YMD = /^\d{8}$/;

function fail(path: string, what: string): never {
  throw new TypeError(`Invalid duty file: ${path} ${what}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkKeys(record: Record<string, unknown>, allowed: ReadonlySet<string>, path: string): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) fail(`${path}.${key}`, "is not a known field");
  }
}

function text(value: unknown, path: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "" || value.length > max) {
    fail(path, `must be a non-empty string of at most ${max} characters`);
  }
  return value;
}

function ymd(value: unknown, path: string): string {
  if (typeof value !== "string" || !YMD.test(value)) fail(path, "must be a date YYYYMMDD");
  try {
    isoWeekdayOfYmd(value);
  } catch {
    fail(path, "is not a calendar date");
  }
  return value;
}

/** Minutes since the start of the service day; hours may exceed 23 after midnight. */
function clockMinutes(value: unknown, path: string): number {
  const match = typeof value === "string" ? CLOCK.exec(value) : null;
  const [, h, m] = match ?? [];
  if (h === undefined || m === undefined) fail(path, 'must be a time "HH:MM"');
  const hours = Number(h);
  if (hours > 47) fail(path, "is more than a day after the start of the service day");
  return hours * 60 + Number(m);
}

/** A length of time "HH:MM", at most a day. */
function duration(value: unknown, path: string): string {
  if (typeof value !== "string" || !/^\d{2}:[0-5]\d$/.test(value) || clockMinutes(value, path) > 24 * 60) fail(path, 'must be a duration "HH:MM"');
  return value;
}

function parseDays(value: unknown, path: string): IsoWeekday[] {
  if (!Array.isArray(value) || value.length === 0) fail(path, "must list at least one weekday");
  let previous = 0;
  return value.map((day: unknown, i) => {
    if (typeof day !== "number" || !Number.isInteger(day) || day < 1 || day > 7 || day <= previous) {
      fail(`${path}[${i}]`, "must be weekdays 1 (Monday) to 7 (Sunday), in order, without repeats");
    }
    previous = day;
    return day as IsoWeekday;
  });
}

const CONNECTION_KEYS: ReadonlySet<string> = new Set(["at", "stop", "line", "trip", "time", "toward", "from", "waits"]);
const LINE_NUMBER = /^[0-9A-Za-z]{1,6}$/;

function parseConnections(value: unknown, path: string): Connection[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 6) fail(path, "must list 1 to 6 connections");
  return value.map((item: unknown, i) => {
    const at = `${path}[${i}]`;
    if (!isRecord(item)) fail(at, "must be an object");
    checkKeys(item, CONNECTION_KEYS, at);
    clockMinutes(item.at, `${at}.at`);
    if (typeof item.line !== "string" || !LINE_NUMBER.test(item.line)) fail(`${at}.line`, "must be a line number");
    if (item.trip !== undefined && (typeof item.trip !== "string" || !/^\d{1,6}$/.test(item.trip))) fail(`${at}.trip`, "must be a trip number");
    if (item.time !== undefined) clockMinutes(item.time, `${at}.time`);
    if (item.waits !== undefined && item.waits !== "driver" && item.waits !== "other") fail(`${at}.waits`, 'must be "driver" or "other"');
    return {
      at: item.at as string,
      stop: text(item.stop, `${at}.stop`, 80),
      line: item.line,
      ...(item.trip === undefined ? {} : { trip: item.trip as string }),
      ...(item.time === undefined ? {} : { time: item.time as string }),
      ...(item.toward === undefined ? {} : { toward: text(item.toward, `${at}.toward`, 80) }),
      ...(item.from === undefined ? {} : { from: text(item.from, `${at}.from`, 80) }),
      ...(item.waits === undefined ? {} : { waits: item.waits as "driver" | "other" }),
    };
  });
}

function parseEntry(value: unknown, path: string): DutyEntry {
  if (!isRecord(value)) fail(path, "must be an object");
  checkKeys(value, ENTRY_KEYS, path);
  const { start, kind, place, vehicle, line, course, note, film, via, connections } = value;
  clockMinutes(start, `${path}.start`);
  if (typeof kind !== "string" || !KINDS.has(kind)) fail(`${path}.kind`, "must be COM, HLP, break, end or other");
  if (vehicle !== null && (typeof vehicle !== "string" || !VEHICLE.test(vehicle))) {
    fail(`${path}.vehicle`, "must be a vehicle number or null");
  }
  if (line !== undefined) text(line, `${path}.line`, 16);
  if (note !== undefined) text(note, `${path}.note`, 200);
  if (via !== undefined) text(via, `${path}.via`, 60);
  if (film !== undefined && (typeof film !== "string" || !FILM.test(film))) {
    fail(`${path}.film`, "must be a film number of 1 to 3 digits");
  }
  const links = connections === undefined ? undefined : parseConnections(connections, `${path}.connections`);
  if (links !== undefined && (kind !== "COM" || course === undefined)) {
    fail(`${path}.connections`, "connections belong to a course (COM with a course number)");
  }
  if ((film !== undefined || via !== undefined) && kind !== "COM") fail(`${path}.film`, "film and via belong to a course (COM)");
  if (typeof film === "string" && typeof course === "string") {
    const known = findFilm(film);
    if (known?.line && known.line !== course.split("-")[0]) fail(`${path}.film`, `film ${film} is for line ${known.line}`);
  }
  if (course !== undefined && (typeof course !== "string" || !COURSE.test(course))) {
    fail(`${path}.course`, 'must look like "LINE-NUMBER"');
  }
  return {
    start: start as string,
    kind: kind as DutyEntry["kind"],
    place: text(place, `${path}.place`, 80),
    vehicle,
    ...(line === undefined ? {} : { line: line as string }),
    ...(course === undefined ? {} : { course: course as string }),
    ...(note === undefined ? {} : { note: note as string }),
    ...(film === undefined ? {} : { film: film as string }),
    ...(via === undefined ? {} : { via: via as string }),
    ...(links === undefined ? {} : { connections: links }),
  };
}

function parseVersion(value: unknown, path: string): DutyVersion {
  if (!isRecord(value)) fail(path, "must be an object");
  checkKeys(value, VERSION_KEYS, path);
  const id = text(value.id, `${path}.id`, 64);
  const service = value.service;
  if (typeof service !== "string" || !SERVICE.test(service)) fail(`${path}.service`, "must be a service number");
  const days = parseDays(value.days, `${path}.days`);
  const dayCode = value.dayCode;
  if (typeof dayCode !== "string" || !CODES.has(dayCode)) fail(`${path}.dayCode`, `must be one of ${DAY_CODES.join(", ")}`);

  const date = value.date === undefined ? undefined : ymd(value.date, `${path}.date`);
  const validFrom = value.validFrom === undefined ? undefined : ymd(value.validFrom, `${path}.validFrom`);
  const validTo = value.validTo === undefined ? undefined : ymd(value.validTo, `${path}.validTo`);
  if (validFrom !== undefined && validTo !== undefined && validFrom > validTo) {
    fail(`${path}.validTo`, "is before validFrom");
  }
  const depot = value.depot;
  if (depot !== undefined && (typeof depot !== "string" || !(DEPOTS as readonly string[]).includes(depot))) {
    fail(`${path}.depot`, `must be one of ${DEPOTS.join(", ")}`);
  }
  const home = value.home;
  if (home !== undefined && (typeof home !== "string" || !(DEPOTS as readonly string[]).includes(home))) {
    fail(`${path}.home`, `must be one of ${DEPOTS.join(", ")}`);
  }
  const workTime = value.workTime === undefined ? undefined : duration(value.workTime, `${path}.workTime`);
  const dutyTime = value.dutyTime === undefined ? undefined : duration(value.dutyTime, `${path}.dutyTime`);
  if (workTime !== undefined && dutyTime !== undefined && clockMinutes(dutyTime, `${path}.dutyTime`) < clockMinutes(workTime, `${path}.workTime`)) {
    fail(`${path}.dutyTime`, "is shorter than workTime");
  }
  if (date !== undefined && !days.includes(isoWeekdayOfYmd(date))) {
    fail(`${path}.date`, "falls on a weekday missing from days");
  }

  const raw = value.entries;
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > MAX_ENTRIES) {
    fail(`${path}.entries`, `must hold 2 to ${MAX_ENTRIES} lines`);
  }
  const entries = raw.map((e: unknown, i) => parseEntry(e, `${path}.entries[${i}]`));
  let previous = -1;
  entries.forEach((e, i) => {
    const minutes = clockMinutes(e.start, `${path}.entries[${i}].start`);
    if (minutes < previous) fail(`${path}.entries[${i}].start`, "is earlier than the line before");
    previous = minutes;
    if (e.kind === "end" && i !== entries.length - 1) fail(`${path}.entries[${i}]`, "ends the service before the last line");
  });
  if (entries.at(-1)?.kind !== "end") fail(`${path}.entries`, "must end with the end of service");

  return {
    id,
    service,
    days,
    dayCode: dayCode as DayCode,
    ...(date === undefined ? {} : { date }),
    ...(validFrom === undefined ? {} : { validFrom }),
    ...(validTo === undefined ? {} : { validTo }),
    ...(depot === undefined ? {} : { depot: depot as Depot }),
    ...(home === undefined ? {} : { home: home as Depot }),
    ...(workTime === undefined ? {} : { workTime }),
    ...(dutyTime === undefined ? {} : { dutyTime }),
    entries,
  };
}

/** Validates a duty file and returns its versions; throws TypeError naming the first fault. */
export function parseDutyFile(json: unknown): DutyVersion[] {
  if (!isRecord(json)) fail("file", "must be an object");
  checkKeys(json, new Set(["format", "versions"]), "file");
  if (json.format !== DUTY_FILE_FORMAT) fail("format", `must be "${DUTY_FILE_FORMAT}"`);
  const raw = json.versions;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_VERSIONS) {
    fail("versions", `must hold 1 to ${MAX_VERSIONS} versions`);
  }
  const versions = raw.map((v: unknown, i) => parseVersion(v, `versions[${i}]`));
  const seen = new Set<string>();
  versions.forEach((v, i) => {
    if (seen.has(v.id)) fail(`versions[${i}].id`, "is used twice");
    seen.add(v.id);
  });
  return versions;
}

/** Service numbers present in the file, in natural order ("9" before "10"). */
export function dutyServices(versions: readonly DutyVersion[]): string[] {
  return [...new Set(versions.map((v) => v.service))].sort((a, b) =>
    a.localeCompare(b, "fr", { numeric: true }),
  );
}
