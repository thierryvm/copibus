/**
 * Small geodesy helpers to point a driver at a stop: distances, bearings,
 * the driving direction at a stop along a GTFS shape, a Street View link
 * facing that direction, and a GPX file of a trip for offline map apps.
 */
import type { Stop, StopTime } from "./network.ts";
import { displayStopName } from "./pronunciation.ts";
import { formatClock } from "./time.ts";

export type LatLon = readonly [number, number];

const EARTH_R = 6_371_008.8;
const rad = (d: number): number => (d * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;

/** Great-circle distance in metres. */
export function haversine(a: LatLon, b: LatLon): number {
  const dLat = rad(b[0] - a[0]);
  const dLon = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Initial bearing from a to b, degrees clockwise from north in [0, 360). */
export function bearing(a: LatLon, b: LatLon): number {
  const dLon = rad(b[1] - a[1]);
  const y = Math.sin(dLon) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The point `distM` metres along the polyline (clamped to its ends); null for an empty line. */
export function pointAlong(line: readonly LatLon[], distM: number): LatLon | null {
  const first = line[0];
  if (!first) return null;
  if (distM <= 0) return first;
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (!a || !b) continue;
    const seg = haversine(a, b);
    if (walked + seg >= distM && seg > 0) {
      const f = (distM - walked) / seg;
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
    walked += seg;
  }
  return line[line.length - 1] ?? first;
}

/**
 * Driving direction at `distM` along the shape: the bearing from that point
 * to the point `aheadM` further on. At the very end of the line it looks back
 * from a point just before. Null when the line is too short to tell.
 */
export function headingAlong(line: readonly LatLon[], distM: number, aheadM = 30): number | null {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    if (a && b) total += haversine(a, b);
  }
  distM = Math.min(Math.max(0, distM), total);
  let from = pointAlong(line, distM);
  let to = pointAlong(line, distM + aheadM);
  if (!from || !to) return null;
  if (haversine(from, to) < 1) {
    to = from;
    from = pointAlong(line, Math.max(0, distM - aheadM));
    if (!from) return null;
  }
  if (haversine(from, to) < 1) return null;
  return bearing(from, to);
}

/**
 * Google Maps Street View link at a point; with a heading the camera faces the
 * driving direction. Without a panorama ID, Google opens whatever 360° photo is
 * closest, including a passer-by's isolated one that leads nowhere: pass the ID
 * of the road view whenever it is known. The point is then only a fallback.
 */
export function streetViewUrl(lat: number, lon: number, heading?: number | null, pano?: string): string {
  let url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
  if (pano) url += `&pano=${encodeURIComponent(pano)}`;
  if (heading === undefined || heading === null || !Number.isFinite(heading)) return url;
  return `${url}&heading=${Math.round(((heading % 360) + 360) % 360) % 360}`;
}

const xml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A stop's name with its platform, unless TEC already put it in the name ("... - Quai C"). */
export function stopLabel(stop: Stop): string {
  const name = displayStopName(stop.name);
  if (!stop.quai || stop.name.toLowerCase().includes(`quai ${stop.quai.toLowerCase()}`)) return name;
  return `${name} · quai ${stop.quai}`;
}

/** A named point of a GPX file; map apps show the name and let the driver route to it. */
export interface GpxPoint {
  lat: number;
  lon: number;
  name: string;
  desc?: string;
}

/** A named line of a GPX file, such as the route of one course. */
export interface GpxTrack {
  name: string;
  line: readonly LatLon[];
}

/** A GPX 1.1 document: named waypoints, plus one track for each known route. */
export function gpxTracksDocument(name: string, points: readonly GpxPoint[], tracks: readonly GpxTrack[]): string {
  const wpts = points.map((p) => {
    const desc = p.desc ? `<desc>${xml(p.desc)}</desc>` : "";
    return `  <wpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}"><name>${xml(p.name)}</name>${desc}</wpt>`;
  });
  const trks = tracks
    .filter((t) => t.line.length > 1)
    .flatMap((t) => [
      `  <trk><name>${xml(t.name)}</name>`,
      `    <trkseg>`,
      ...t.line.map(([la, lo]) => `      <trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"/>`),
      `    </trkseg>`,
      `  </trk>`,
    ]);
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<gpx version="1.1" creator="Copibus" xmlns="http://www.topografix.com/GPX/1/1">`,
    `  <metadata><name>${xml(name)}</name></metadata>`,
    ...wpts,
    ...trks,
    `</gpx>`,
    "",
  ].join("\n");
}

/** A GPX 1.1 document: named waypoints, plus the route as a track when one is known. */
export function gpxDocument(name: string, points: readonly GpxPoint[], line: readonly LatLon[] | null): string {
  return gpxTracksDocument(name, points, line ? [{ name, line }] : []);
}

/**
 * The stops of a course as waypoints named with their times. The first and
 * last stops say "Départ" and "Terminus" (with the course, when given) so
 * they stand out in the map app's list of points.
 */
function courseWaypoints(stops: readonly StopTime[], course?: string): GpxPoint[] {
  const last = stops.length - 1;
  const tag = course ? ` ${course}` : "";
  return stops.map((s, i): GpxPoint => {
    const label = stopLabel(s.stop);
    const at = { lat: s.stop.lat, lon: s.stop.lon };
    if (i === 0) {
      return { ...at, name: `Départ${tag} ${formatClock(s.departure)} · ${label}`, desc: "Premier arrêt de la course : place-toi à ce poteau." };
    }
    if (i === last) return { ...at, name: `Terminus${tag} ${formatClock(s.arrival)} · ${label}` };
    return { ...at, name: `${formatClock(s.departure)} · ${label}` };
  });
}

/** One course as GPX: the GTFS shape as a track, and each stop as a waypoint. */
export function tripGpx(name: string, line: readonly LatLon[], stops: readonly StopTime[]): string {
  return gpxDocument(name, courseWaypoints(stops), line);
}

/** One course of a day, for {@link dayGpx}. */
export interface DayLeg {
  course: string;
  title: string;
  line: readonly LatLon[];
  stops: readonly StopTime[];
}

/**
 * A whole day as one GPX file: every course's route as its own track and
 * every stop as a waypoint, so the driver loads the day once in the map app.
 */
export function dayGpx(name: string, legs: readonly DayLeg[]): string {
  return gpxTracksDocument(
    name,
    legs.flatMap((l) => courseWaypoints(l.stops, l.course)),
    legs.map((l) => ({ name: l.title, line: l.line })),
  );
}

/** A file name safe on every system, from a GPX title such as "12:45 64-18 Sprimont → Guillemins". */
export function gpxFileName(title: string): string {
  const safe = title
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/→/g, "-")
    .replace(/:/g, "h")
    .replace(/[^0-9A-Za-z-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return `copibus_${safe || "trajet"}.gpx`;
}
