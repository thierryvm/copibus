/**
 * Small geodesy helpers to point a driver at a stop: distances, bearings,
 * the driving direction at a stop along a GTFS shape, a Street View link
 * facing that direction, and a GPX file of a trip for offline map apps.
 */
import type { StopTime } from "./network.ts";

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

/** Google Maps Street View link at a point; with a heading the camera faces the driving direction. */
export function streetViewUrl(lat: number, lon: number, heading?: number | null): string {
  const base = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
  if (heading === undefined || heading === null || !Number.isFinite(heading)) return base;
  return `${base}&heading=${Math.round(((heading % 360) + 360) % 360) % 360}`;
}

const xml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A GPX 1.1 document: the route as a track and each stop as a waypoint. */
export function tripGpx(name: string, line: readonly LatLon[], stops: readonly StopTime[]): string {
  const wpts = stops
    .map(
      (s) =>
        `  <wpt lat="${s.stop.lat.toFixed(6)}" lon="${s.stop.lon.toFixed(6)}"><name>${xml(
          s.stop.quai ? `${s.stop.name} (quai ${s.stop.quai})` : s.stop.name,
        )}</name></wpt>`,
    )
    .join("\n");
  const pts = line.map(([la, lo]) => `      <trkpt lat="${la.toFixed(6)}" lon="${lo.toFixed(6)}"/>`).join("\n");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<gpx version="1.1" creator="Copibus" xmlns="http://www.topografix.com/GPX/1/1">`,
    `  <metadata><name>${xml(name)}</name></metadata>`,
    wpts,
    `  <trk><name>${xml(name)}</name>`,
    `    <trkseg>`,
    pts,
    `    </trkseg>`,
    `  </trk>`,
    `</gpx>`,
    "",
  ].join("\n");
}
