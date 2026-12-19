/**
 * Live bus positions from the TEC SIRI Vehicle Monitoring feed (Belgian
 * Mobility, ADR 0005): parsed on the server, which keeps the key, then sent to
 * the phone as a short list. Used to show where the colleague's bus of a
 * connection is.
 */
import { bearing, haversine } from "./geo.ts";

export interface LiveVehicle {
  /** Public line number read from the SIRI line reference ("727"). */
  readonly line: string;
  /** The SIRI line reference without its BE:BMC wrapper (a normalised GTFS route_id). */
  readonly route: string;
  /** The SIRI journey reference (a normalised GTFS trip_id), when given. */
  readonly trip?: string;
  readonly vehicle?: string;
  readonly lat: number;
  readonly lon: number;
  readonly bearing?: number;
  /** ISO time of the position. */
  readonly recordedAt: string;
  readonly destination?: string;
  /** Seconds behind (positive) or ahead of the timetable, when the feed gives it. */
  readonly delaySec?: number;
}

export interface LiveFeed {
  /** ISO time the feed was produced. */
  readonly at: string;
  readonly vehicles: readonly LiveVehicle[];
}

const REF = /^BE:BMC:[A-Za-z]+:(.*):$/;

/** SIRI JSON values come as a string, a { value } object, or a list of those. */
function text(v: unknown): string | undefined {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (v && typeof v === "object" && "value" in v) return text((v as { value: unknown }).value);
  return undefined;
}

function unref(v: unknown): string | undefined {
  const s = text(v);
  if (s === undefined) return undefined;
  const m = REF.exec(s);
  return m ? m[1] : s;
}

/** "gr_tec_L0727_24310" or "gr:tec:L0727-24310" → "727". */
export function lineOfRoute(route: string): string | undefined {
  const m = /L0*([0-9]+[A-Za-z]?)[_-]/.exec(route);
  return m ? m[1] : undefined;
}

/** ISO 8601 duration ("PT2M30S", "-PT45S") → seconds. */
export function isoDurationSeconds(d: string): number | undefined {
  const m = /^(-)?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(d);
  if (!m || d === "P" || d === "-P" || d.endsWith("T")) return undefined;
  const s = Number(m[2] ?? 0) * 86400 + Number(m[3] ?? 0) * 3600 + Number(m[4] ?? 0) * 60 + Number(m[5] ?? 0);
  return Math.round(m[1] ? -s : s);
}

function num(v: unknown): number | undefined {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** Every vehicle of the feed with a line and a position; anything malformed is skipped. */
export function parseVehicleMonitoring(doc: unknown): LiveFeed {
  const delivery = (doc as { ServiceDelivery?: Record<string, unknown> } | null)?.ServiceDelivery;
  const at = text(delivery?.ResponseTimestamp) ?? "";
  const vm = delivery?.VehicleMonitoringDelivery;
  const first = Array.isArray(vm) ? (vm[0] as Record<string, unknown> | undefined) : undefined;
  const activity = Array.isArray(first?.VehicleActivity) ? (first.VehicleActivity as unknown[]) : [];
  const vehicles: LiveVehicle[] = [];
  for (const a of activity) {
    if (!a || typeof a !== "object") continue;
    const act = a as Record<string, unknown>;
    const mvj = act.MonitoredVehicleJourney as Record<string, unknown> | undefined;
    if (!mvj) continue;
    const route = unref(mvj.LineRef);
    const line = route ? (lineOfRoute(route) ?? text(mvj.PublishedLineName)) : undefined;
    const loc = mvj.VehicleLocation as Record<string, unknown> | undefined;
    const lat = num(loc?.Latitude);
    const lon = num(loc?.Longitude);
    if (!route || !line || lat === undefined || lon === undefined) continue;
    const framed = mvj.FramedVehicleJourneyRef as Record<string, unknown> | undefined;
    const trip = unref(framed?.DatedVehicleJourneyRef);
    const vehicle = unref(mvj.VehicleRef);
    const bearing = num(mvj.Bearing);
    const destination = text(mvj.DestinationName);
    const delay = text(mvj.Delay);
    const delaySec = delay ? isoDurationSeconds(delay) : undefined;
    vehicles.push({
      line,
      route,
      ...(trip ? { trip } : {}),
      ...(vehicle ? { vehicle } : {}),
      lat,
      lon,
      ...(bearing !== undefined ? { bearing } : {}),
      recordedAt: text(act.RecordedAtTime) ?? at,
      ...(destination ? { destination } : {}),
      ...(delaySec !== undefined ? { delaySec } : {}),
    });
  }
  return { at, vehicles };
}

/** Lines asked by the phone: public numbers only, at most six. Null when the query is not valid. */
export function parseLinesQuery(q: string | null): string[] | null {
  if (!q) return null;
  const lines = [...new Set(q.split(",").map((s) => s.trim().toUpperCase()))];
  if (lines.length === 0 || lines.length > 6 || !lines.every((l) => /^[0-9]{1,4}[A-Z]?$/.test(l))) return null;
  return lines;
}

/** Buses farther than this from the connection stop belong to another line with the same number. */
export const CONNECTION_RADIUS_M = 25_000;

export interface NearestBus {
  readonly vehicle: LiveVehicle;
  /** Straight-line metres to the connection stop. */
  readonly metres: number;
  /** Seconds since the position was taken. */
  readonly ageSec: number;
}

/** Where the connection's bus goes and comes from, as the sheet says it. */
export interface BusDirection {
  readonly toward?: string | undefined;
  readonly from?: string | undefined;
}

// Words that say nothing about a direction: every town has a "gare" or a "place".
const COMMON = new Set(["gare", "sncb", "eglise", "place", "centre", "quai", "rue", "route", "avenue", "chaussee", "pont"]);

function placeWords(name: string | undefined): Set<string> {
  if (!name) return new Set();
  return new Set(
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2 && !COMMON.has(w)),
  );
}

function shares(a: Set<string>, b: Set<string>): boolean {
  for (const w of a) if (b.has(w)) return true;
  return false;
}

/**
 * The bus of the given line nearest to the connection stop, among positions
 * younger than five minutes. Line numbers repeat across Wallonia, so a bus
 * beyond CONNECTION_RADIUS_M is never taken for the colleague's. When the
 * sheet says where the other bus comes from or goes, a bus whose destination
 * is the place it comes from runs the other way and is left out, and a bus
 * heading where it goes is preferred over a nearer one heading elsewhere.
 */
export function nearestBus(
  feed: LiveFeed,
  line: string,
  stop: { lat: number; lon: number },
  nowMs: number,
  direction: BusDirection = {},
): NearestBus | null {
  const toward = placeWords(direction.toward);
  const from = placeWords(direction.from);
  let best: NearestBus | null = null;
  let bestRank = -1;
  for (const v of feed.vehicles) {
    if (v.line !== line.toUpperCase()) continue;
    const seen = Date.parse(v.recordedAt);
    const ageSec = Number.isFinite(seen) ? Math.max(0, Math.round((nowMs - seen) / 1000)) : Infinity;
    if (ageSec > 300) continue;
    const metres = haversine([stop.lat, stop.lon], [v.lat, v.lon]);
    if (metres > CONNECTION_RADIUS_M) continue;
    const dest = placeWords(v.destination);
    if (from.size > 0 && dest.size > 0 && shares(dest, from) && !shares(dest, toward)) continue;
    const rank = toward.size > 0 && shares(dest, toward) ? 1 : 0;
    if (!best || rank > bestRank || (rank === bestRank && metres < best.metres)) {
      best = { vehicle: v, metres, ageSec };
      bestRank = rank;
    }
  }
  return best;
}

/** Whether the colleague's bus is coming to the stop, standing at it, or driving away from it. */
export type BusMotion = "at-stop" | "approaching" | "leaving" | "unknown";

/** Closer than this to the stop, the bus is at it (GPS and stop positions are a few dozen metres off). */
export const AT_STOP_M = 150;
/** A move smaller than this between two positions is GPS noise, not a direction. */
const MOVE_M = 40;

/**
 * Which way the bus moves relative to the stop: from its previous position in
 * the feed (same vehicle, or same trip) when it moved enough, otherwise from
 * the heading the feed gives. "unknown" rather than a guess: a standing bus
 * away from the stop may be waiting at its terminus.
 */
export function busMotion(bus: NearestBus, stop: { lat: number; lon: number }, previous: LiveFeed | null): BusMotion {
  if (bus.metres < AT_STOP_M) return "at-stop";
  const v = bus.vehicle;
  const before = previous?.vehicles.find((p) => (v.vehicle !== undefined && p.vehicle === v.vehicle) || (v.trip !== undefined && p.trip === v.trip));
  if (before && before.recordedAt !== v.recordedAt) {
    const was = haversine([stop.lat, stop.lon], [before.lat, before.lon]);
    if (bus.metres < was - MOVE_M) return "approaching";
    if (bus.metres > was + MOVE_M) return "leaving";
  }
  if (v.bearing !== undefined) {
    const toStop = bearing([v.lat, v.lon], [stop.lat, stop.lon]);
    const diff = Math.abs(((v.bearing - toStop + 540) % 360) - 180);
    if (diff < 70) return "approaching";
    if (diff > 110) return "leaving";
  }
  return "unknown";
}

/** "à 1,2 km, vu il y a 20 s" for the card; the voice says it in words. */
function whereLabel(metres: number): string {
  return metres < 150 ? "à l'arrêt" : metres < 1000 ? `à ${Math.round(metres / 50) * 50} m` : `à ${(metres / 1000).toFixed(1).replace(".", ",")} km`;
}

export function nearestBusLabel(b: NearestBus): string {
  const where = whereLabel(b.metres);
  const age = b.ageSec < 60 ? `vu il y a ${Math.max(5, Math.round(b.ageSec / 5) * 5)} s` : `vu il y a ${Math.round(b.ageSec / 60)} min`;
  return `${where}, ${age}`;
}

export function nearestBusSentence(line: string, b: NearestBus): string {
  if (b.metres < 150) return `Le bus de la ${line} est déjà à l'arrêt.`;
  const where = b.metres < 1000 ? `${Math.round(b.metres / 50) * 50} mètres` : `${(b.metres / 1000).toFixed(1).replace(".", ",")} kilomètre${b.metres >= 2000 ? "s" : ""}`;
  return `Le bus de la ${line} est à ${where}.`;
}

/** The fleet number read from the SIRI vehicle reference ("V101620_1" → "101620"), when there is one. */
export function fleetNumber(v: LiveVehicle): string | undefined {
  const m = /(\d{3,})/.exec(v.vehicle ?? "");
  return m ? m[1] : undefined;
}

const MOTION_WORDS: Record<BusMotion, string> = {
  "at-stop": "à l'arrêt de correspondance",
  approaching: "vient vers l'arrêt",
  leaving: "s'éloigne de l'arrêt",
  unknown: "sens pas clair",
};

/**
 * Where the colleague's bus is, without ambiguity, for the card:
 * "Bus 101620 (ligne 727) · à 1,2 km, vient vers l'arrêt · vu il y a 20 s".
 */
export function connectionBusLabel(line: string, b: NearestBus, motion: BusMotion): string {
  const fleet = fleetNumber(b.vehicle);
  const who = fleet ? `Bus ${fleet} (ligne ${line})` : `Bus de la ligne ${line}`;
  const where = motion === "at-stop" ? MOTION_WORDS[motion] : `${whereLabel(b.metres)}, ${MOTION_WORDS[motion]}`;
  const age = b.ageSec < 60 ? `vu il y a ${Math.max(5, Math.round(b.ageSec / 5) * 5)} s` : `vu il y a ${Math.round(b.ageSec / 60)} min`;
  return `${who} · ${where} · ${age}`;
}
