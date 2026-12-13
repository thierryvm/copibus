/**
 * Live bus positions from the TEC SIRI Vehicle Monitoring feed (Belgian
 * Mobility, ADR 0005): parsed on the server, which keeps the key, then sent to
 * the phone as a short list. Used to show where the colleague's bus of a
 * connection is.
 */
import { haversine } from "./geo.ts";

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

/**
 * The bus of the given line nearest to the connection stop, among positions
 * younger than five minutes. Line numbers repeat across Wallonia, so a bus
 * beyond CONNECTION_RADIUS_M is never taken for the colleague's.
 */
export function nearestBus(feed: LiveFeed, line: string, stop: { lat: number; lon: number }, nowMs: number): NearestBus | null {
  let best: NearestBus | null = null;
  for (const v of feed.vehicles) {
    if (v.line !== line.toUpperCase()) continue;
    const seen = Date.parse(v.recordedAt);
    const ageSec = Number.isFinite(seen) ? Math.max(0, Math.round((nowMs - seen) / 1000)) : Infinity;
    if (ageSec > 300) continue;
    const metres = haversine([stop.lat, stop.lon], [v.lat, v.lon]);
    if (metres > CONNECTION_RADIUS_M) continue;
    if (!best || metres < best.metres) best = { vehicle: v, metres, ageSec };
  }
  return best;
}

/** "à 1,2 km, vu il y a 20 s" for the card; the voice says it in words. */
export function nearestBusLabel(b: NearestBus): string {
  const where = b.metres < 150 ? "à l'arrêt" : b.metres < 1000 ? `à ${Math.round(b.metres / 50) * 50} m` : `à ${(b.metres / 1000).toFixed(1).replace(".", ",")} km`;
  const age = b.ageSec < 60 ? `vu il y a ${Math.max(5, Math.round(b.ageSec / 5) * 5)} s` : `vu il y a ${Math.round(b.ageSec / 60)} min`;
  return `${where}, ${age}`;
}

export function nearestBusSentence(line: string, b: NearestBus): string {
  if (b.metres < 150) return `Le bus de la ${line} est déjà à l'arrêt.`;
  const where = b.metres < 1000 ? `${Math.round(b.metres / 50) * 50} mètres` : `${(b.metres / 1000).toFixed(1).replace(".", ",")} kilomètre${b.metres >= 2000 ? "s" : ""}`;
  return `Le bus de la ${line} est à ${where}.`;
}
