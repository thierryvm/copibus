/**
 * Reads the paper service sheet of the depot binder ("OM" page: one row per
 * course or empty run) from OCR text, then settles every course against the
 * TEC timetable. OCR mainly identifies the courses: times, stops and order
 * come from the GTFS, which always wins. Nothing is guessed silently: what
 * the text and the timetable do not settle is returned as unresolved and the
 * driver fixes it field by field before saving.
 *
 * Works on several texts at once (two OCR passes of the same photo, extra
 * pages): every value is taken from the first text that gives a legible one.
 */
import { DEPOT_ROUTES, findCourseTrip, routeLineCode } from "./course.ts";
import type { DayCode, DutyEntry, DutyVersion } from "./duty.ts";
import { FILMS } from "./films.ts";
import { tripsOn, type LinePackage, type Trip } from "./network.ts";
import type { IsoWeekday } from "./serviceMask.ts";
import { stopLabel } from "./geo.ts";
import { displayStopName } from "./pronunciation.ts";
import { formatClock } from "./time.ts";

export type OmPeriod = "scolaire" | "vacances" | "toujours";

export interface OmHeader {
  readonly service: string | null;
  readonly variant: string | null;
  /** Eight positions: Monday..Sunday, then "8" for public holidays. */
  readonly mask: string | null;
  readonly period: OmPeriod | null;
  /** "HH:MM" of each shift start (Déb Serv 1..3) and end (Fin Serv 1..3). */
  readonly starts: readonly (string | null)[];
  readonly ends: readonly (string | null)[];
  /** "Temps de travail" printed under the table, to check or complete the shifts. */
  readonly workTime: string | null;
  /** The sheet asks to lock the doors with the square key at the depot. */
  readonly squareKey: boolean;
}

export interface OmRow {
  readonly kind: "COM" | "HLP";
  readonly line: string | null;
  /** Trip number ("voyage"), null when unreadable. */
  readonly voyage: string | null;
  readonly vehicle: string | null;
  /** Legible "HH:MM" times of the row, in reading order. */
  readonly times: readonly string[];
  /** Times among `times` read back from an impossible hour (a "1" read as "4"). */
  readonly repaired: readonly string[];
  readonly from: string | null;
  readonly film: string | null;
  readonly via: string | null;
  /** A row with neither a legible line code nor "à vide": a course whose code was lost, or an empty run. */
  readonly uncoded?: boolean;
}

/** A one-course page of the binder: "N° Ligne : 64 … N° Voyage : 24 … NUM. VOITURE : 505045". */
export interface OmVoyagePage {
  readonly line: string;
  readonly voyage: string;
  readonly vehicle: string | null;
}

export interface OmSheet {
  readonly header: OmHeader;
  readonly rows: readonly OmRow[];
  readonly voyages: readonly OmVoyagePage[];
}

const TIME = /(?<![\d:])([01]?\d|2[0-7])\s?[:]\s?([0-5]\d)(?![\d:])/g;

function hhmm(h: string, m: string): string {
  return `${h.padStart(2, "0")}:${m}`;
}

function timesIn(text: string): string[] {
  return [...text.matchAll(TIME)].map((m) => hhmm(m[1] ?? "", m[2] ?? ""));
}

/** A leading "1" the printed font makes Tesseract read as "4" ("46:10" for 16:10): an impossible hour, read back as 1x. */
const MISREAD_TIME = /(?<![\d:])4([0-9])\s?:\s?([0-5]\d)(?![\d:])/g;

/** The times of a row in reading order, and which of them were read back from a misread hour. */
function rowTimes(text: string): { times: string[]; repaired: string[] } {
  const found: { at: number; time: string; repaired: boolean }[] = [];
  for (const m of text.matchAll(TIME)) found.push({ at: m.index, time: hhmm(m[1] ?? "", m[2] ?? ""), repaired: false });
  for (const m of text.matchAll(MISREAD_TIME)) found.push({ at: m.index, time: hhmm(`1${m[1] ?? ""}`, m[2] ?? ""), repaired: true });
  found.sort((a, b) => a.at - b.at);
  return { times: found.map((f) => f.time), repaired: found.filter((f) => f.repaired).map((f) => f.time) };
}

/** "06:43" → 403; minutes after midnight. */
export function omMinutes(time: string): number {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return h * 60 + m;
}

function clockOf(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function norm(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

/** A legible 8-position mask ("**3*****", "12*45***"); null when garbled. */
export function readOmMask(raw: string): string | null {
  const mask = raw.padEnd(8, "*").slice(0, 8);
  if (raw.length > 8) return null;
  for (let i = 0; i < 8; i++) {
    const c = mask[i];
    if (c !== "*" && c !== String(i + 1)) return null;
  }
  return mask === "********" ? null : mask;
}

function first<T>(values: readonly (T | null)[]): T | null {
  for (const v of values) if (v !== null) return v;
  return null;
}

function readHeader(text: string): OmHeader {
  const flat = text.replace(/\s+/g, " ");
  const service = /\bOM\s*[:;]\s*(\d{3})\b/.exec(flat)?.[1] ?? /\bService\s*[:;]\s*(\d{3})\b/.exec(flat)?.[1] ?? null;
  const variant = /\bVersion\s*[:;]\s*([A-Z][A-Z0-9]{1,3})\b/.exec(flat)?.[1] ?? null;
  const rawMask = /Validit[ée]\s*[:;]\s*([*\d]{5,8})/.exec(flat)?.[1];
  const mask = rawMask === undefined ? null : readOmMask(rawMask);
  const periodText = /P[ée]riode\s*[:;]\s*([^:]{0,40})/.exec(flat)?.[1];
  let period: OmPeriod | null = null;
  if (periodText !== undefined) {
    const p = norm(periodText);
    if (/vacance|conge/.test(p)) period = "vacances";
    else if (/scolaire/.test(p)) period = "scolaire";
    else if (/toujours/.test(p)) period = "toujours";
  }
  const starts: (string | null)[] = [null, null, null];
  const ends: (string | null)[] = [null, null, null];
  for (const m of flat.matchAll(/(\S+)?\s*Serv\s*([123])\s*[:;,. ]*\s*([01]?\d|2[0-7])[:.]([0-5]\d)(?!\d)/g)) {
    const slot = Number(m[2]) - 1;
    const time = hhmm(m[3] ?? "", m[4] ?? "");
    const target = /^fin$/i.test(m[1] ?? "") ? ends : starts;
    if (target[slot] === null) target[slot] = time;
  }
  const work = /Temps de travail\s*[:;]\s*(\d{1,2}):([0-5]\d)/.exec(flat);
  return {
    service,
    variant,
    mask,
    period,
    starts,
    ends,
    workTime: work ? hhmm(work[1] ?? "", work[2] ?? "") : null,
    squareKey: /cl[ée] carr[ée]e/i.test(flat),
  };
}

const ROW_WORD = /\b(?:OUT|IN|0UT)\b/;
const EMPTY_RUN = /\bA\s*V[I1l]DE\b|\bAVIDE\b/i;
const SKIP = /Serv\s*\d|travail|Remarques|Validit|Version|P[ée]riode|\d{2}\/\d{2}\/\d{4}/i;

function lineCode(text: string, known: ReadonlySet<string>): { line: string; voyage: string | null } | null {
  const coded = /(?<![\d:])0+([1-9]\d{1,2})\s+(\S+)/.exec(text);
  if (coded?.[1] && known.has(coded[1])) {
    const v = coded[2] ?? "";
    return { line: coded[1], voyage: /^\d{1,4}$/.test(v) ? v : null };
  }
  const bare = /^\W*(?:\d{6}\s+)?(\d{2,3})\s+(\d{1,4})\b(?!:)/.exec(text);
  if (bare?.[1] && known.has(bare[1])) return { line: bare[1], voyage: bare[2] ?? null };
  return null;
}

/** "SPA Spa Pompea" → "Spa Pompea"; "Aywaille, Gare SNCB" → "Aywaille Gare SNCB". */
export function cleanOmPlace(raw: string): string | null {
  let words = raw
    .replace(/[,;|]/g, " ")
    .split(/\s+/)
    .filter((w) => /\p{L}{2,}/u.test(w) || /^[A-Z]$/.test(w));
  while (words.length > 1 && words[0] !== undefined && words[1] !== undefined && norm(words[0]) === norm(words[1])) words = words.slice(1);
  // Trailing OCR crumbs of one or two letters ("Ce", "il") after the place.
  while (words.length > 1 && (words.at(-1) ?? "").length <= 2 && !/^(?:[A-Z]|D[eu]|La|Le)$/.test(words.at(-1) ?? "")) words = words.slice(0, -1);
  const place = words.join(" ").trim();
  return place.length >= 3 ? place : null;
}

function readRow(text: string, previous: string, known: ReadonlySet<string>): OmRow | null {
  if (SKIP.test(text)) return null;
  const { times, repaired } = rowTimes(text);
  const outAt = ROW_WORD.exec(text);
  const code = lineCode(text, known) ?? (outAt && !ROW_WORD.test(previous) && timesIn(previous).length === 0 ? lineCode(previous, known) : null);
  // A course whose line and trip number are legible is kept even when no time is: the TEC gives it.
  if (times.length === 0 && !(code?.voyage && outAt)) return null;
  const emptyRun = EMPTY_RUN.test(text) || (EMPTY_RUN.test(previous) && timesIn(previous).length === 0);
  if (!outAt && !code && !emptyRun) return null;
  const kind = code && !emptyRun ? "COM" : "HLP";
  const afterOut = outAt ? text.slice(outAt.index + outAt[0].length) : text;
  const firstTime = new RegExp(`${TIME.source}|${MISREAD_TIME.source}`).exec(afterOut);
  const from = firstTime ? cleanOmPlace(afterOut.slice(0, firstTime.index)) : null;
  const vehicle = /(?<![\d:])(\d{6})(?![\d:])/.exec(text)?.[1] ?? /(?<![\d:])(\d{6})(?![\d:])/.exec(previous)?.[1] ?? null;
  const line = kind === "COM" ? (code?.line ?? null) : null;
  let film: string | null = null;
  if (line) {
    for (const m of text.matchAll(/(?<![\d:])(\d{3})(?![\d:])/g)) {
      const f = m[1] ?? "";
      if (f !== code?.voyage && Object.hasOwn(FILMS, f) && FILMS[f]?.line === line) film = f;
    }
  }
  const via = /\bvia\s*([A-ZÀ-Ý][\p{L}'’]+(?:-[A-ZÀ-Ý][\p{L}'’]+)*)/u.exec(text)?.[1] ?? null;
  const uncoded = !code && !emptyRun;
  return { kind, line, voyage: kind === "COM" ? (code?.voyage ?? null) : null, vehicle, times, repaired, from, film, via, ...(uncoded ? { uncoded } : {}) };
}

function readVoyagePage(flat: string): OmVoyagePage | null {
  const line = /N°?\s*Ligne\s*[:;]\s*(\d{1,4})/i.exec(flat)?.[1];
  const voyage = /N°?\s*Voyage\s*[:;]\s*(\d{1,4})/i.exec(flat)?.[1];
  if (!line || !voyage) return null;
  const vehicle = /VOITURE\s*[:;]\s*(\d{6})/i.exec(flat)?.[1] ?? null;
  return { line: line.replace(/^0+(?=\d)/, ""), voyage, vehicle };
}

/** Parses the OCR texts of the binder pages (summary page, optional one-course pages). */
export function parseOmSheet(texts: readonly string[], lines: readonly string[] = Object.keys(DEPOT_ROUTES)): OmSheet {
  const known = new Set(lines);
  const headers = texts.map(readHeader);
  const pick = <K extends keyof OmHeader>(k: K) => first(headers.map((h) => h[k] as OmHeader[K] | null));
  const header: OmHeader = {
    service: pick("service"),
    variant: pick("variant"),
    mask: pick("mask"),
    period: pick("period"),
    starts: [0, 1, 2].map((i) => first(headers.map((h) => h.starts[i] ?? null))),
    ends: [0, 1, 2].map((i) => first(headers.map((h) => h.ends[i] ?? null))),
    workTime: pick("workTime"),
    squareKey: headers.some((h) => h.squareKey),
  };
  const rows: OmRow[] = [];
  const voyages: OmVoyagePage[] = [];
  for (const text of texts) {
    const page = readVoyagePage(text.replace(/\s+/g, " "));
    if (page && !/Itin[ée]raire et horaire/i.test(text)) {
      if (!voyages.some((v) => v.line === page.line && v.voyage === page.voyage)) voyages.push(page);
      continue;
    }
    let previous = "";
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const row = readRow(line, previous, known);
      if (row) rows.push(row);
      previous = line;
    }
  }
  return { header, rows, voyages };
}

/** One line of the draft shown to the driver before saving. */
export interface OmItem {
  readonly kind: "COM" | "HLP";
  /** "HH:MM"; for a course, the TEC departure. */
  readonly start: string;
  readonly place: string;
  readonly vehicle: string | null;
  readonly line?: string;
  readonly course?: string;
  /** Arrival "HH:MM" from the TEC, for courses. */
  readonly arrival?: string;
  readonly end?: string;
  readonly film?: string;
  /** True when the film comes from the depot's film list (line, destination and via), not from the sheet. */
  readonly filmGuessed?: boolean;
  readonly via?: string;
  /** "ok": settled; "check": settled but something differs; "unresolved": blocks saving. */
  readonly status: "ok" | "check" | "unresolved";
  readonly note: string;
}

export interface OmDraft {
  readonly starts: readonly (string | null)[];
  readonly ends: readonly (string | null)[];
  readonly items: readonly OmItem[];
  /** Remarks for the driver (a derived shift time, a work time that does not add up). */
  readonly checks: readonly string[];
}

/** "AYWAILLE Gare SNCB" → "Aywaille, Gare SNCB": the name as the screen shows it. */
export function tidyStopName(name: string): string {
  return displayStopName(name);
}

function stopName(trip: Trip, index: number): string {
  const stop = index < 0 ? trip.times.at(index)?.stop : trip.times[index]?.stop;
  if (!stop) return "";
  return stopLabel(stop);
}

function tripClock(seconds: number | undefined): string {
  return seconds === undefined ? "" : formatClock(seconds);
}

/** The film of the depot list for this line, destination and via, when exactly one fits. */
export function guessFilm(line: string, headsign: string, via: string | null): string | null {
  const town = norm(headsign).split(/\s+/)[0] ?? "";
  const hits = Object.entries(FILMS).filter(([, f]) => {
    if (f.line !== line) return false;
    const label = norm(f.label);
    const [dest = "", viaPart] = label.split(" via ");
    if (!dest.includes(town === "liege" ? "liege" : town)) return false;
    return via === null ? viaPart === undefined : (viaPart ?? "").startsWith(norm(via));
  });
  return hits.length === 1 ? (hits[0]?.[0] ?? null) : null;
}

interface Settled {
  readonly trip: Trip;
  readonly line: string;
  readonly note: string;
  readonly status: "ok" | "check";
}

function tripsOfLine(packages: readonly LinePackage[], line: string, ymd: string, routes: Readonly<Record<string, string>>): Trip[] {
  const routeId = Object.hasOwn(routes, line) ? routes[line] : undefined;
  if (routeId === undefined) return [];
  const code = routeLineCode(routeId);
  return packages.filter((p) => routeLineCode(p.route.id) === code).flatMap((p) => tripsOn(p, ymd));
}

function departsAt(trip: Trip, time: string): boolean {
  const d = trip.times[0]?.departure;
  return d !== undefined && Math.round(d / 60) === omMinutes(time);
}

function arrivesAt(trip: Trip, time: string): boolean {
  const a = trip.times.at(-1)?.arrival;
  return a !== undefined && Math.round(a / 60) === omMinutes(time);
}

/** Finds the TEC trip of a row: by its number when the time agrees, else by the times read. */
function settleRow(row: OmRow, packages: readonly LinePackage[], ymd: string, routes: Readonly<Record<string, string>>, hints: readonly OmVoyagePage[]): Settled | null {
  const line = row.line;
  if (!line) return null;
  let byNumber: Trip | null = null;
  const voyage = row.voyage;
  if (voyage) {
    const m = findCourseTrip(packages, `${line}-${voyage}`, ymd, undefined, routes);
    if (m.status === "found") byNumber = m.trip;
  }
  const trips = tripsOfLine(packages, line, ymd, routes);
  const byTime = trips.filter((t) => row.times.some((time) => departsAt(t, time)));
  const byBoth = byTime.length > 1 ? byTime.filter((t) => row.times.some((time) => arrivesAt(t, time))) : byTime;
  if (byNumber) {
    if (row.times.some((time) => departsAt(byNumber, time))) return { trip: byNumber, line, status: "ok", note: "Identique au TEC" };
    const timed = byBoth.length === 1 ? byBoth[0] : undefined;
    if (timed && timed.id !== byNumber.id) {
      return { trip: timed, line, status: "check", note: `Voyage lu ${voyage ?? "?"}, mais à cette heure le TEC fait rouler le voyage ${timed.shortName ?? "?"} : retenu` };
    }
    return { trip: byNumber, line, status: "ok", note: "Voyage lu ; heure prise au TEC" };
  }
  if (byBoth.length === 1 && byBoth[0]) return { trip: byBoth[0], line, status: "check", note: "Numéro de voyage illisible : retrouvé au TEC par l'heure" };
  // A one-course page of the binder can name the trip the summary row lost.
  for (const hint of hints.filter((h) => h.line === line)) {
    const m = findCourseTrip(packages, `${line}-${hint.voyage}`, ymd, undefined, routes);
    if (m.status === "found" && (row.times.length === 0 || row.times.some((time) => departsAt(m.trip, time)))) {
      return { trip: m.trip, line, status: "ok", note: "Retrouvé grâce à la page du voyage" };
    }
  }
  return null;
}

/** A row whose line code was lost: the one TEC trip of the depot's lines leaving that town at that time. */
function settleUncoded(row: OmRow, packages: readonly LinePackage[], ymd: string, routes: Readonly<Record<string, string>>): Settled | null {
  const t = row.times[0];
  const town = norm(row.from ?? "").split(/[\s,]+/)[0] ?? "";
  if (t === undefined || town.length < 3) return null;
  const hits: { trip: Trip; line: string }[] = [];
  for (const line of Object.keys(routes)) {
    for (const trip of tripsOfLine(packages, line, ymd, routes)) {
      if (!departsAt(trip, t)) continue;
      const first = norm(trip.times[0] === undefined ? "" : stopName(trip, 0)).split(/[\s,]+/)[0] ?? "";
      if (first === town) hits.push({ trip, line });
    }
  }
  const hit = hits.length === 1 ? hits[0] : undefined;
  return hit ? { trip: hit.trip, line: hit.line, status: "check", note: "Ligne et voyage illisibles : retrouvé au TEC par l'heure et le lieu de départ" } : null;
}

/**
 * Builds the draft day: every course settled against the TEC trips running
 * on `ymd` (a date the version runs), empty runs between them, shift times
 * from the sheet (a missing one is derived from the printed work time).
 */
export function buildOmDraft(
  sheet: OmSheet,
  packages: readonly LinePackage[],
  ymd: string,
  routes: Readonly<Record<string, string>> = DEPOT_ROUTES,
): OmDraft {
  const checks: string[] = [];
  const courses = new Map<string, { settled: Settled; row: OmRow; vehicle: string | null; film: string | null; via: string | null }>();
  const unresolved: OmRow[] = [];
  for (const row of sheet.rows.filter((r) => r.kind === "COM")) {
    const settled = settleRow(row, packages, ymd, routes, sheet.voyages);
    if (!settled) {
      unresolved.push(row);
      continue;
    }
    const key = `${settled.line}-${settled.trip.shortName ?? settled.trip.id}`;
    const seen = courses.get(key);
    const hint = sheet.voyages.find((v) => v.line === settled.line && v.voyage === settled.trip.shortName);
    if (!seen) {
      courses.set(key, { settled, row, vehicle: row.vehicle ?? hint?.vehicle ?? null, film: row.film, via: row.via });
    } else {
      courses.set(key, {
        settled: seen.settled.status === "ok" ? seen.settled : settled,
        row: seen.row,
        vehicle: seen.vehicle ?? row.vehicle ?? hint?.vehicle ?? null,
        film: seen.film ?? row.film,
        via: seen.via ?? row.via,
      });
    }
  }

  // Rows without a line code nor "à vide": a course when one TEC trip leaves that town at that time.
  const recovered = new Set<OmRow>();
  for (const row of sheet.rows.filter((r) => r.uncoded)) {
    const settled = settleUncoded(row, packages, ymd, routes);
    if (!settled) continue;
    recovered.add(row);
    const key = `${settled.line}-${settled.trip.shortName ?? settled.trip.id}`;
    if (!courses.has(key)) courses.set(key, { settled, row, vehicle: row.vehicle, film: null, via: row.via });
  }

  const items: OmItem[] = [];
  for (const [key, c] of courses) {
    const trip = c.settled.trip;
    const start = tripClock(trip.times[0]?.departure);
    // A film read on the sheet wins, unless its text contradicts the route mention read beside it
    // ("505 Aywaille" next to "via Lincé" is a misread "506 Aywaille via Lincé").
    const guess = guessFilm(c.settled.line, trip.headsign, c.via);
    const readLabel = c.film ? norm(FILMS[c.film]?.label ?? "") : "";
    const contradicts = c.film !== null && c.via !== null && guess !== null && guess !== c.film && !readLabel.includes(`via ${norm(c.via)}`);
    const film = contradicts ? guess : (c.film ?? guess);
    items.push({
      kind: "COM",
      start,
      place: stopName(trip, 0),
      vehicle: c.vehicle,
      line: c.settled.line,
      course: key,
      arrival: tripClock(trip.times.at(-1)?.arrival),
      end: stopName(trip, -1),
      ...(film ? { film } : {}),
      ...(film && film !== c.film ? { filmGuessed: true } : {}),
      ...(c.via ? { via: c.via } : {}),
      status: c.settled.status,
      note: c.settled.note,
    });
  }
  const spans = items.map((i) => [omMinutes(i.start), omMinutes(i.arrival ?? i.start)] as const);
  const inCourse = (t: number) => spans.some(([a, b]) => t >= a && t <= b);

  // Unreadable courses: kept (they block saving) unless another pass already settled them.
  const blocked = new Set<number>();
  for (const row of unresolved) {
    const t = row.times[0];
    if (t === undefined) {
      checks.push(`Une course de la ligne ${row.line ?? "?"} n'a pas pu être lue : compare avec la feuille.`);
      continue;
    }
    const at = omMinutes(t);
    if (inCourse(at) || blocked.has(at)) continue;
    blocked.add(at);
    items.push({
      kind: "COM",
      start: t,
      place: row.from ?? "Lieu illisible",
      vehicle: row.vehicle,
      ...(row.line ? { line: row.line } : {}),
      status: "unresolved",
      note: row.line ? `Ligne ${row.line} : aucune course TEC trouvée à ${t}. Tape le numéro de course (ex. ${row.line}-12).` : "Course illisible.",
    });
  }

  const hlpAt = new Set<number>();
  for (const row of sheet.rows.filter((r) => r.kind === "HLP" && !recovered.has(r))) {
    const t = row.times[0];
    if (t === undefined) continue;
    const at = omMinutes(t);
    // An empty run never starts inside a course; a second reading of the same run is dropped.
    if (hlpAt.has(at) || spans.some(([a, b]) => at >= a && at < b)) continue;
    hlpAt.add(at);
    const after = items.find((i) => i.kind === "COM" && i.arrival !== undefined && omMinutes(i.arrival) === at);
    const fromDepot = row.from !== null && /d[ée]p[ôo]t/i.test(row.from);
    const place = after?.end ?? (fromDepot ? (/sprimont|florz/i.test(row.from ?? "") ? "Sprimont Dépôt" : "Banneux Dépôt") : row.from);
    const reread = row.repaired.includes(t);
    items.push({
      kind: "HLP",
      start: t,
      place: place ?? "Lieu illisible",
      vehicle: row.vehicle,
      status: place ? (reread || row.uncoded ? "check" : "ok") : "unresolved",
      note: place
        ? reread
          ? "Trajet à vide · heure relue (un 1 lu comme 4) : vérifie"
          : row.uncoded
            ? "Lu comme trajet à vide, sans « à vide » lisible : vérifie sur la feuille"
            : "Trajet à vide"
        : "Lieu de départ illisible",
    });
  }
  items.sort((a, b) => omMinutes(a.start) - omMinutes(b.start));

  // A course ending somewhere else than where the next task starts: a row may be missing.
  const town = (place: string) => norm(place).split(/[\s,]+/)[0] ?? "";
  items.forEach((item, i) => {
    const next = items[i + 1];
    if (item.kind !== "COM" || !item.end || !item.arrival || !next) return;
    if (town(item.end) !== town(next.place)) {
      checks.push(`Après ${item.course ?? "la course"} (arrivée ${item.arrival} à ${item.end}), la ligne suivante part de ${next.place} à ${next.start} : il manque peut-être une ligne.`);
    }
  });
  const { starts, ends } = completeShifts(sheet.header, items, checks);
  // Empty runs take the bus of the course they lead to (or come from) in the same part of the day.
  const shiftOf = (t: number) => starts.findIndex((s, i) => s !== null && t >= omMinutes(s) && t < omMinutes(ends[i] ?? "99:99"));
  const withBus = items.map((item, i) => {
    if (item.kind !== "HLP" || item.vehicle) return item;
    const shift = shiftOf(omMinutes(item.start));
    const same = (x: OmItem) => x.kind === "COM" && x.vehicle !== null && shiftOf(omMinutes(x.start)) === shift;
    const next = items.slice(i + 1).find(same);
    const prev = items.slice(0, i).reverse().find(same);
    const vehicle = next?.vehicle ?? prev?.vehicle ?? null;
    return vehicle ? { ...item, vehicle } : item;
  });
  return { starts, ends, items: withBus, checks };
}

function completeShifts(header: OmHeader, items: readonly OmItem[], checks: string[]): { starts: (string | null)[]; ends: (string | null)[] } {
  const starts = [...header.starts];
  const ends = [...header.ends];
  // Shifts in use: those with a bound read, plus the first.
  let count = 1;
  for (let i = 0; i < 3; i++) if (starts[i] !== null || ends[i] !== null) count = i + 1;
  starts.length = count;
  ends.length = count;
  const missing: number[] = [];
  for (let i = 0; i < count; i++) {
    if (starts[i] === null) missing.push(i * 2);
    if (ends[i] === null) missing.push(i * 2 + 1);
  }
  const work = header.workTime === null ? null : omMinutes(header.workTime);
  if (work !== null && missing.length === 1) {
    const slot = missing[0] ?? 0;
    let known = 0;
    for (let i = 0; i < count; i++) {
      if (i * 2 !== slot && i * 2 + 1 !== slot) known += omMinutes(ends[i] ?? "0:0") - omMinutes(starts[i] ?? "0:0");
    }
    const shift = Math.floor(slot / 2);
    const rest = work - known;
    const value = slot % 2 === 0 ? omMinutes(ends[shift] ?? "0:0") - rest : omMinutes(starts[shift] ?? "0:0") + rest;
    if (rest > 0 && value > 0) {
      const time = clockOf(value);
      if (slot % 2 === 0) starts[shift] = time;
      else ends[shift] = time;
      checks.push(`${slot % 2 === 0 ? "Début" : "Fin"} de la partie ${shift + 1} illisible : ${time}, calculé avec le temps de travail (${header.workTime ?? ""}). Vérifie.`);
    }
  } else if (work !== null && missing.length === 0) {
    let total = 0;
    for (let i = 0; i < count; i++) total += omMinutes(ends[i] ?? "0:0") - omMinutes(starts[i] ?? "0:0");
    if (total !== work) checks.push(`Les heures de début et de fin donnent ${clockOf(total)} de travail, la feuille dit ${header.workTime ?? ""} : relis-les.`);
  }
  // A shift end read before its last task is misread.
  for (let i = 0; i < count; i++) {
    const s = starts[i];
    const e = ends[i];
    if (s && e && omMinutes(e) <= omMinutes(s)) checks.push(`Partie ${i + 1} : fin ${e} avant le début ${s}, relis ces heures.`);
  }
  if (items.length > 0 && starts[0] && omMinutes(items[0]?.start ?? "99:99") < omMinutes(starts[0])) {
    checks.push(`La première tâche (${items[0]?.start ?? ""}) est avant la prise de service ${starts[0]} : relis.`);
  }
  return { starts, ends };
}

/** What still blocks saving; empty when the draft can be saved. */
export function omBlockers(draft: OmDraft, service: string, days: readonly IsoWeekday[]): string[] {
  const out: string[] = [];
  if (!/^\d{1,4}$/.test(service)) out.push("numéro de service manquant");
  if (days.length === 0) out.push("aucun jour choisi");
  draft.starts.forEach((s, i) => s === null && out.push(`début de la partie ${i + 1} manquant`));
  draft.ends.forEach((e, i) => e === null && out.push(`fin de la partie ${i + 1} manquante`));
  for (const item of draft.items) if (item.status === "unresolved") out.push(`${item.start} : ${item.note}`);
  if (!draft.items.some((i) => i.kind === "COM")) out.push("aucune course lue");
  for (const item of omOutsideShifts(draft)) out.push(`${item.start} : en dehors des heures de service, corrige un début ou une fin de partie`);
  return out;
}

/** The days of a sheet mask (positions 1..7; the 8th, public holidays, is the FE day code). */
export function omDays(mask: string | null): IsoWeekday[] {
  if (!mask) return [];
  const days: IsoWeekday[] = [];
  for (let i = 0; i < 7; i++) if (mask[i] !== "*") days.push((i + 1) as IsoWeekday);
  return days;
}

/** The TEC day code a sheet suggests (the driver can change it). */
export function omDayCode(days: readonly IsoWeekday[], period: OmPeriod | null): DayCode {
  if (days.length === 1 && days[0] === 6) return "SA";
  if (days.length === 1 && days[0] === 7) return "DI";
  if (period === "vacances") return "VA";
  if (days.length === 1 && days[0] === 3) return "ME";
  return "N3";
}

/** The draft as a duty version, depot visits included; throws when the draft still has blockers. */
export function omToVersion(
  draft: OmDraft,
  meta: { service: string; variant: string | null; days: readonly IsoWeekday[]; dayCode: DayCode; squareKey: boolean },
): DutyVersion {
  const blockers = omBlockers(draft, meta.service, meta.days);
  if (blockers.length > 0) throw new Error(`draft not ready: ${blockers.join("; ")}`);
  const depot = draft.items.some((i) => /sprimont/i.test(i.place) && /d[ée]p[ôo]t/i.test(i.place)) ? "Sprimont Dépôt" : "Banneux Dépôt";
  const key = meta.squareKey ? ". Au dépôt, fermer les portes à la clé carrée" : "";
  const entries: DutyEntry[] = [];
  const count = draft.starts.length;
  for (let i = 0; i < count; i++) {
    const s = draft.starts[i] ?? "";
    const e = draft.ends[i] ?? "";
    entries.push({ start: s, kind: "other", place: depot, vehicle: null, note: i === 0 ? "Prise de service" : "Reprise de service" });
    for (const item of draft.items) {
      const t = omMinutes(item.start);
      if (t < omMinutes(s) || t >= omMinutes(e)) continue;
      entries.push({
        start: item.start,
        kind: item.kind,
        place: item.place,
        vehicle: item.vehicle,
        ...(item.line ? { line: item.line } : {}),
        ...(item.course ? { course: item.course } : {}),
        ...(item.film ? { film: item.film } : {}),
        ...(item.via ? { via: item.via } : {}),
      });
    }
    entries.push(
      i === count - 1
        ? { start: e, kind: "end", place: depot, vehicle: null, note: `Fin de service${meta.squareKey ? ". Fermer les portes à la clé carrée" : ""}` }
        : { start: e, kind: "break", place: depot, vehicle: null, note: `Coupure${key}` },
    );
  }
  const outside = draft.items.filter((item) => !entries.some((x) => x.start === item.start && x.kind === item.kind));
  if (outside.length > 0) throw new Error(`tasks outside the shifts: ${outside.map((x) => x.start).join(", ")}`);
  const mask = Array.from({ length: 7 }, (_, i) => (meta.days.includes((i + 1) as IsoWeekday) ? String(i + 1) : "*")).join("");
  return {
    id: `${meta.service}-${meta.variant ?? "FARDE"}-${mask}-${meta.dayCode}`,
    service: meta.service,
    days: [...meta.days].sort((a, b) => a - b),
    dayCode: meta.dayCode,
    ...(depot === "Sprimont Dépôt" ? { depot: "Sprimont" as const } : {}),
    entries,
  };
}

/** Tasks outside every shift: shown so the driver fixes a shift time before saving. */
export function omOutsideShifts(draft: OmDraft): OmItem[] {
  return draft.items.filter((item) => {
    const t = omMinutes(item.start);
    return !draft.starts.some((s, i) => {
      const e = draft.ends[i];
      return s !== null && e !== null && e !== undefined && t >= omMinutes(s) && t < omMinutes(e);
    });
  });
}
