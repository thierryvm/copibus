/**
 * TEC disruption notices (diversions, works, moved or closed stops, cancelled
 * trips) from the official GTFS-RT "alert" feed published by Belgian Mobility
 * (ADR 0005, ADR 0015). The server reads the feed, keeps the notices of the
 * lines the phone asks for, and the phone matches them to the day's courses.
 *
 * The feed names routes, stops and trips with the same ids as the static GTFS
 * (gr:tec:L0065-24185, gs:tec:LSphote2, gt:tec:…), so a notice is tied to a
 * course without guessing. It describes a diversion in words only: the
 * itinerary is never given as a line, so Ève never invents one. Around the
 * stops a notice names, she says to follow the diversion signs and keeps quiet
 * about turns and stops that may be wrong.
 */

/** What the notice does to the service, from the GTFS-RT Effect. */
export type AlertEffect = "no-service" | "reduced" | "detour" | "stop-moved" | "modified" | "other";

export interface AlertPeriod {
  /** Epoch milliseconds; absent means open-ended. */
  readonly start?: number;
  readonly end?: number;
}

export interface TransitAlert {
  /** The feed's own id ("rs:tec:…"), stable while the notice lives. */
  readonly id: string;
  readonly effect: AlertEffect;
  /** The cause in plain French ("travaux", "événement"…), when the feed gives a useful one. */
  readonly cause: string | null;
  /** "Sprimont | Travaux | Lignes 65 - 727" as written by the TEC. */
  readonly header: string;
  readonly description: string;
  /** The notice on letec.be, when given. */
  readonly url: string | null;
  readonly periods: readonly AlertPeriod[];
  /** Whole lines touched (GTFS route_id), without a stop. */
  readonly routes: readonly string[];
  /** Stops touched (GTFS stop_id), each with the line it was named for (null: every line). */
  readonly stops: readonly { readonly stop: string; readonly route: string | null }[];
  /** Single trips touched (cancellations): GTFS trip_id and service date YYYYMMDD when given. */
  readonly trips: readonly { readonly trip: string; readonly date: string | null }[];
}

export interface AlertFeed {
  /** ISO time the feed was produced. */
  readonly at: string;
  readonly alerts: readonly TransitAlert[];
}

// GTFS-RT Alert.Effect values.
const EFFECTS: Readonly<Record<number, AlertEffect>> = {
  1: "no-service",
  2: "reduced",
  4: "detour",
  6: "modified",
  9: "stop-moved",
};

// GTFS-RT Alert.Cause values. The TEC sets "demonstration" (5) for markets,
// festivities and many itinerary changes, so it is told as an event.
const CAUSES: Readonly<Record<number, string>> = {
  3: "problème technique",
  4: "grève",
  5: "événement",
  6: "accident",
  8: "météo",
  9: "entretien",
  10: "travaux",
  11: "intervention de police",
  12: "urgence médicale",
};

/** The French text of a GTFS-RT TranslatedString (the first one otherwise). */
function translated(v: unknown): string {
  const list = (v as { translation?: unknown } | null)?.translation;
  if (!Array.isArray(list)) return "";
  const items = list.filter((t): t is { text: string; language?: string } => typeof (t as { text?: unknown })?.text === "string");
  const fr = items.find((t) => t.language === "fr") ?? items[0];
  return fr ? fr.text.replace(/\s+/g, " ").trim() : "";
}

function epochMs(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  // Far-future ends ("until further notice", year 2200) are kept as open-ended.
  if (!Number.isFinite(n) || n <= 0 || n > 4_000_000_000) return undefined;
  return n * 1000;
}

/** "C0043-24249" (as written inside a trip descriptor) → "gr:tec:C0043-24249". */
function fullRouteId(id: string): string {
  return id.includes(":") ? id : `gr:tec:${id}`;
}

/**
 * Every notice of a GTFS-RT alert feed (served as JSON by Belgian Mobility).
 * Anything malformed is skipped; a notice that names neither a line, a stop
 * nor a trip is of no use to a course and is dropped.
 */
export function parseGtfsRtAlerts(doc: unknown): AlertFeed {
  const d = doc as { header?: { timestamp?: unknown }; entity?: unknown } | null;
  const ts = epochMs(d?.header?.timestamp);
  const entities = Array.isArray(d?.entity) ? d.entity : [];
  const alerts: TransitAlert[] = [];
  for (const e of entities) {
    const id = (e as { id?: unknown } | null)?.id;
    const a = (e as { alert?: Record<string, unknown> } | null)?.alert;
    if (typeof id !== "string" || !a || typeof a !== "object") continue;
    const routes = new Set<string>();
    const stops = new Map<string, { stop: string; route: string | null }>();
    const trips = new Map<string, { trip: string; date: string | null }>();
    for (const ie of Array.isArray(a.informedEntity) ? (a.informedEntity as unknown[]) : []) {
      if (!ie || typeof ie !== "object") continue;
      const x = ie as { routeId?: unknown; stopId?: unknown; trip?: { tripId?: unknown; startDate?: unknown; routeId?: unknown } };
      const route = typeof x.routeId === "string" && x.routeId ? x.routeId : null;
      if (x.trip && typeof x.trip.tripId === "string") {
        const date = typeof x.trip.startDate === "string" && /^\d{8}$/.test(x.trip.startDate) ? x.trip.startDate : null;
        trips.set(`${x.trip.tripId}|${date ?? ""}`, { trip: x.trip.tripId, date });
        const tr = route ?? (typeof x.trip.routeId === "string" ? fullRouteId(x.trip.routeId) : null);
        if (tr) routes.add(tr);
        continue;
      }
      if (typeof x.stopId === "string" && x.stopId) stops.set(`${x.stopId}|${route ?? ""}`, { stop: x.stopId, route });
      else if (route) routes.add(route);
    }
    // A line named only together with stops is touched at those stops, not everywhere.
    for (const s of stops.values()) if (s.route) routes.delete(s.route);
    if (routes.size === 0 && stops.size === 0 && trips.size === 0) continue;
    const periods: AlertPeriod[] = [];
    for (const p of Array.isArray(a.activePeriod) ? (a.activePeriod as unknown[]) : []) {
      const start = epochMs((p as { start?: unknown } | null)?.start);
      const end = epochMs((p as { end?: unknown } | null)?.end);
      periods.push({ ...(start !== undefined ? { start } : {}), ...(end !== undefined ? { end } : {}) });
    }
    const effectNo = typeof a.effect === "number" ? a.effect : -1;
    const causeNo = typeof a.cause === "number" ? a.cause : -1;
    alerts.push({
      id,
      effect: EFFECTS[effectNo] ?? "other",
      cause: CAUSES[causeNo] ?? null,
      header: translated(a.headerText),
      description: translated(a.descriptionText),
      url: translated(a.url) || null,
      periods,
      routes: [...routes],
      stops: [...stops.values()],
      trips: [...trips.values()],
    });
  }
  return { at: ts !== undefined ? new Date(ts).toISOString() : "", alerts };
}

/** The lines a notice touches, by its whole-line, stop and trip entries. */
export function alertRoutes(a: TransitAlert): Set<string> {
  const out = new Set(a.routes);
  for (const s of a.stops) if (s.route) out.add(s.route);
  return out;
}

/** The notices of these lines only (GTFS route ids), for the phone. */
export function alertsForRoutes(feed: AlertFeed, routeIds: readonly string[]): AlertFeed {
  const wanted = new Set(routeIds);
  return { at: feed.at, alerts: feed.alerts.filter((a) => [...alertRoutes(a)].some((r) => wanted.has(r))) };
}

/** Route ids asked by the phone ("gr:tec:L0065-24185"): at most twelve. Null when the query is not valid. */
export function parseRoutesQuery(q: string | null): string[] | null {
  if (!q) return null;
  const ids = [...new Set(q.split(",").map((s) => s.trim()))];
  if (ids.length === 0 || ids.length > 12 || !ids.every((r) => /^gr:tec:[A-Z][0-9A-Z]{4}-[0-9]{3,6}$/.test(r))) return null;
  return ids;
}

/** True when the notice applies at some moment of [fromMs, toMs]. No period means always. */
export function alertActiveDuring(a: TransitAlert, fromMs: number, toMs: number): boolean {
  if (a.periods.length === 0) return true;
  return a.periods.some((p) => (p.start === undefined || p.start <= toMs) && (p.end === undefined || p.end >= fromMs));
}

export interface CourseAlert {
  readonly alert: TransitAlert;
  /** The whole course is cancelled (a notice on this very trip). */
  readonly cancelled: boolean;
  /** Indexes, in the course's stops, of the stops the notice names (empty: the whole line). */
  readonly stopIndexes: readonly number[];
}

export interface AlertCourseRef {
  readonly routeId: string;
  readonly tripId?: string | undefined;
  /** Service day YYYYMMDD. */
  readonly ymd: string;
  /** The course's stops, in order (GTFS stop ids). */
  readonly stopIds: readonly string[];
  /** When the course runs, epoch ms. */
  readonly fromMs: number;
  readonly toMs: number;
}

/**
 * The notices that concern one course: a notice on its trip (cancellation),
 * on stops it serves, or on its whole line. A notice on stops of the line that
 * this course does not serve (the other direction, another branch) is left out.
 */
export function alertsForCourse(alerts: readonly TransitAlert[], c: AlertCourseRef): CourseAlert[] {
  const out: CourseAlert[] = [];
  for (const a of alerts) {
    if (!alertActiveDuring(a, c.fromMs, c.toMs)) continue;
    const onTrip = c.tripId !== undefined && a.trips.some((t) => t.trip === c.tripId && (t.date === null || t.date === c.ymd));
    if (onTrip) {
      out.push({ alert: a, cancelled: a.effect === "no-service", stopIndexes: [] });
      continue;
    }
    if (a.trips.length > 0 && a.routes.length === 0 && a.stops.length === 0) continue;
    const named = new Set(a.stops.filter((s) => s.route === null || s.route === c.routeId).map((s) => s.stop));
    const stopIndexes = c.stopIds.flatMap((id, i) => (named.has(id) ? [i] : []));
    if (stopIndexes.length > 0) {
      out.push({ alert: a, cancelled: false, stopIndexes });
      continue;
    }
    // A notice on the whole line, unless it is a single-trip notice of the same line.
    if (a.routes.includes(c.routeId) && a.trips.length === 0) out.push({ alert: a, cancelled: false, stopIndexes: [] });
  }
  return out;
}

/** "Sprimont" from "Sprimont | Travaux | Lignes 65 - 727"; null when the header has no place. */
export function alertPlace(a: TransitAlert): string | null {
  const parts = a.header.split("|").map((s) => s.trim()).filter(Boolean);
  return parts.length >= 2 && parts[0] ? parts[0] : null;
}

/** The short label of a notice on screen: "Déviation · Sprimont · travaux". */
export function alertLabel(ca: CourseAlert): string {
  const a = ca.alert;
  const what = ca.cancelled
    ? "Course annoncée supprimée"
    : a.effect === "stop-moved"
      ? "Arrêt déplacé ou non desservi"
      : a.effect === "detour"
        ? "Déviation"
        : a.effect === "no-service"
          ? "Service interrompu"
          : a.effect === "reduced"
            ? "Service réduit"
            : "Perturbation";
  return [what, alertPlace(a), a.cause].filter((s): s is string => !!s).join(" · ");
}

/** The notice's own text, cut at a sentence end, short enough to be heard while driving. */
export function alertSpokenText(a: TransitAlert, max = 220): string {
  const text = a.description || a.header;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf(", "));
  return `${(end > 60 ? cut.slice(0, end) : cut).trim()}…`;
}

/**
 * What Ève says when a course with a notice starts: what the TEC wrote, and
 * the plain rule that the GPS route may be wrong there.
 */
export function alertCourseSentence(ca: CourseAlert, stopNames: readonly string[]): string {
  if (ca.cancelled) return `Attention, le TEC annonce cette course supprimée. Vérifie avec le dispatching.`;
  const names = [...new Set(ca.stopIndexes.map((i) => stopNames[i]).filter((n): n is string => !!n))];
  const where = names.length > 0 ? ` L'arrêt ${names.slice(0, 2).join(" et ")} est touché.` : "";
  const text = alertSpokenText(ca.alert);
  return `Avis TEC sur cette course : ${text}${where} Dans la zone, suis les panneaux de déviation.`;
}

/** Metres before the first named stop where Ève warns and stops guiding turns. */
export const DETOUR_BEFORE_M = 700;
/** Metres after the last named stop where turns and stops are said again. */
export const DETOUR_AFTER_M = 400;

export interface DetourZone {
  readonly from: number;
  readonly to: number;
  readonly alert: TransitAlert;
  /** First and last named stop, in course order. */
  readonly firstStop: number;
  readonly lastStop: number;
}

/**
 * Stretches of the course where a diversion or a moved stop is announced,
 * along the course line (metres), from the stops the notices name. The
 * diversion itself is not in the feed: in a zone, Ève does not call turns or
 * stops, does not say "off route", and tells the driver to follow the signs.
 */
export function detourZones(courseAlerts: readonly CourseAlert[], alongs: readonly number[]): DetourZone[] {
  const zones: DetourZone[] = [];
  for (const ca of courseAlerts) {
    if (ca.cancelled || ca.stopIndexes.length === 0) continue;
    const wordy = /dévi|travaux|non[- ]desservi|déplac/i.test(`${ca.alert.header} ${ca.alert.description}`);
    if (ca.alert.effect === "reduced" || (ca.alert.effect === "other" && !wordy)) continue;
    const first = Math.min(...ca.stopIndexes);
    const last = Math.max(...ca.stopIndexes);
    const a0 = alongs[first];
    const a1 = alongs[last];
    if (a0 === undefined || a1 === undefined) continue;
    zones.push({ from: Math.max(0, a0 - DETOUR_BEFORE_M), to: a1 + DETOUR_AFTER_M, alert: ca.alert, firstStop: first, lastStop: last });
  }
  return zones.sort((x, y) => x.from - y.from);
}

/** The zone the bus is in (or entering), from where it is along the course. */
export function detourZoneAt(zones: readonly DetourZone[], along: number | null): DetourZone | null {
  if (along === null) return null;
  return zones.find((z) => along >= z.from && along <= z.to) ?? null;
}

/** Said once on entering a zone. */
export function detourEnterSentence(z: DetourZone, stopNames: readonly string[]): string {
  const first = stopNames[z.firstStop];
  const where = alertPlace(z.alert);
  const at = first ? ` avant ${first}` : where ? ` à ${where}` : "";
  return `Déviation annoncée${at}. Suis les panneaux de déviation, je ne te donne plus de direction jusqu'après la zone.`;
}

/** Said once on leaving a zone, when the bus is back on the course line. */
export const DETOUR_EXIT_SENTENCE = "Fin de la zone de déviation. Je reprends le guidage.";

/** A whole-line notice older than this is likely already in the timetable's route: shown, not said. */
export const OLD_LINE_NOTICE_MS = 90 * 24 * 3600_000;

/**
 * Whether Ève reads a notice aloud when its course starts. Cancellations and
 * notices on stops of the course always; a whole-line notice only while it is
 * recent, so a years-old "itinerary changed" notice does not nag every course.
 */
export function alertWorthSaying(ca: CourseAlert, nowMs: number): boolean {
  if (ca.cancelled || ca.stopIndexes.length > 0) return true;
  const starts = ca.alert.periods.map((p) => p.start).filter((s): s is number => s !== undefined);
  if (starts.length === 0) return false;
  return nowMs - Math.max(...starts.filter((s) => s <= nowMs), -Infinity) < OLD_LINE_NOTICE_MS;
}
