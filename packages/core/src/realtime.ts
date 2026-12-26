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

/** Lines asked by the phone: public numbers only, at most twelve (the driving map shows every line of the depot). Null when the query is not valid. */
export function parseLinesQuery(q: string | null): string[] | null {
  if (!q) return null;
  const lines = [...new Set(q.split(",").map((s) => s.trim().toUpperCase()))];
  if (lines.length === 0 || lines.length > 12 || !lines.every((l) => /^[0-9]{1,4}[A-Z]?$/.test(l))) return null;
  return lines;
}

/** A bus of the feed as seen from the connection stop. */
export interface SeenBus {
  readonly vehicle: LiveVehicle;
  /** Straight-line metres to the connection stop. */
  readonly metres: number;
  /** Seconds since the position was taken. */
  readonly ageSec: number;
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
export function busMotion(bus: SeenBus, stop: { lat: number; lon: number }, previous: LiveFeed | null): BusMotion {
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

/** "à 1,2 km" for the card. */
function whereLabel(metres: number): string {
  return metres < 150 ? "à l'arrêt" : metres < 1000 ? `à ${Math.round(metres / 50) * 50} m` : `à ${(metres / 1000).toFixed(1).replace(".", ",")} km`;
}

/** The fleet number read from the SIRI vehicle reference ("V101620_1" → "101620"), when there is one. */
export function fleetNumber(v: LiveVehicle): string | undefined {
  const m = /(\d{3,})/.exec(v.vehicle ?? "");
  return m ? m[1] : undefined;
}

const MOTION_WORDS: Record<BusMotion | "arrived", string> = {
  arrived: "arrivé à l'arrêt de correspondance",
  "at-stop": "à l'arrêt de correspondance",
  approaching: "vient vers l'arrêt",
  leaving: "s'éloigne de l'arrêt",
  unknown: "sens pas clair",
};

/**
 * Where the colleague's bus is, without ambiguity, for the card:
 * "Bus 101620 (ligne 727) · à 1,2 km, vient vers l'arrêt · vu il y a 20 s".
 */
export function connectionBusLabel(line: string, b: SeenBus, motion: BusMotion | "arrived"): string {
  const fleet = fleetNumber(b.vehicle);
  const who = fleet ? `Bus ${fleet} (ligne ${line})` : `Bus de la ligne ${line}`;
  const where = motion === "at-stop" || motion === "arrived" ? MOTION_WORDS[motion] : `${whereLabel(b.metres)}, ${MOTION_WORDS[motion]}`;
  const age = b.ageSec < 60 ? `vu il y a ${Math.max(5, Math.round(b.ageSec / 5) * 5)} s` : `vu il y a ${Math.round(b.ageSec / 60)} min`;
  return `${who} · ${where} · ${age}`;
}
