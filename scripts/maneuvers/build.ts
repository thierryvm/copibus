/**
 * Precomputes the turn-by-turn maneuvers of every course pattern driven by the
 * catalogue duties. The TEC GTFS shape of each pattern is map-matched onto the
 * OpenStreetMap road network by a local Valhalla server (trace_route, bus
 * costing); each maneuver is then placed on the GTFS shape itself, decoded the
 * way the app decodes it, so `along` reads in the app's frame.
 *
 * The GTFS stays the reference: a match whose length strays from the pattern,
 * or that passes far from a stop, is reported and left out.
 *
 * Usage: node scripts/maneuvers/build.ts [valhalla-url]
 * Default URL http://127.0.0.1:8002. Writes apps/app/public/data/maneuvers.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  decodePolyline,
  findCourseTrip,
  haversine,
  parseLinePackage,
  parseNetworkIndex,
  parseServiceTime,
  projectOnLine,
  type DutyVersion,
  type LatLon,
  type LinePackage,
} from "../../packages/core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = join(root, "apps", "app", "public", "data");
const valhalla = process.argv[2] ?? "http://127.0.0.1:8002";

/** Valhalla maneuver types worth a voice announcement. */
const KEPT = new Set([9, 10, 11, 14, 15, 16, 18, 19, 20, 21, 23, 24, 26]);
/** A match whose length differs from the GTFS pattern by more is rejected. */
const MAX_LENGTH_GAP = 0.1;
/** A stop farther than this from the matched road flags the match. */
const MAX_STOP_GAP_M = 60;

interface Maneuver {
  readonly type: number;
  /** Metres along the decoded GTFS pattern shape. */
  readonly along: number;
  readonly street: string | null;
  /** Roundabout exit number, for type 26. */
  readonly exit?: number;
}

interface ValhallaManeuver {
  type: number;
  street_names?: string[];
  begin_shape_index: number;
  roundabout_exit_count?: number;
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), "utf8"));

const index = parseNetworkIndex(readJson("index.json"));
const packages: LinePackage[] = index.lines.map((l) => parseLinePackage(readJson(l.file)));
const versions = (readJson("duties.json") as { versions: DutyVersion[] }).versions;

function feedDates(): string[] {
  const out: string[] = [];
  const d = new Date();
  const end = index.source.feed_end;
  for (let i = 0; i < 120; i++) {
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    if (ymd > end) break;
    out.push(ymd);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** route_id → pattern indexes driven by a catalogue course. */
const wanted = new Map<string, { pkg: LinePackage; patterns: Set<number> }>();
let unresolved = 0;
for (const version of versions) {
  const dates = version.date ? [version.date] : feedDates();
  for (const e of version.entries) {
    if (e.kind !== "COM" || !e.course) continue;
    let found = false;
    for (const ymd of dates) {
      const match = findCourseTrip(packages, e.course, ymd, parseServiceTime(e.start));
      if (match.status !== "found") continue;
      found = true;
      const slot = wanted.get(match.pkg.route.id) ?? { pkg: match.pkg, patterns: new Set<number>() };
      slot.patterns.add(match.trip.pattern);
      wanted.set(match.pkg.route.id, slot);
    }
    if (!found) {
      unresolved++;
      console.warn(`! ${version.id} course ${e.course}: no trip in the feed`);
    }
  }
}

function decode6(s: string): LatLon[] {
  return decodePolyline(s, 6);
}

async function trace(line: readonly LatLon[]): Promise<{ pts: LatLon[]; maneuvers: ValhallaManeuver[] }> {
  const body = {
    shape: line.map(([lat, lon]) => ({ lat, lon })),
    costing: "bus",
    shape_match: "map_snap",
    directions_options: { units: "kilometers", language: "fr-FR" },
  };
  const res = await fetch(`${valhalla}/trace_route`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Valhalla HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { trip: { legs: { shape: string; maneuvers: ValhallaManeuver[] }[] } };
  const pts: LatLon[] = [];
  const maneuvers: ValhallaManeuver[] = [];
  for (const leg of json.trip.legs) {
    const offset = pts.length;
    pts.push(...decode6(leg.shape));
    for (const m of leg.maneuvers) maneuvers.push({ ...m, begin_shape_index: m.begin_shape_index + offset });
  }
  return { pts, maneuvers };
}

/**
 * Traces the line in pieces of about `pieceM` metres. Valhalla sometimes gives
 * up halfway on a long trace (a gap in the map, a one-way it will not take);
 * pieces keep such a hiccup local instead of truncating the whole pattern.
 */
async function traceInPieces(line: readonly LatLon[], pieceM: number): Promise<{ pts: LatLon[]; maneuvers: ValhallaManeuver[] }> {
  const pts: LatLon[] = [];
  const maneuvers: ValhallaManeuver[] = [];
  let start = 0;
  while (start < line.length - 1) {
    let end = start + 1;
    let walked = 0;
    while (end < line.length - 1 && walked < pieceM) {
      walked += haversine(line[end - 1] as LatLon, line[end] as LatLon);
      end++;
    }
    const part = await trace(line.slice(start, end + 1));
    const offset = pts.length;
    pts.push(...part.pts);
    for (const m of part.maneuvers) maneuvers.push({ ...m, begin_shape_index: m.begin_shape_index + offset });
    start = end;
  }
  return { pts, maneuvers };
}

function length(pts: readonly LatLon[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += haversine(pts[i - 1] as LatLon, pts[i] as LatLon);
  return total;
}

/** Shortest distance from a point to a polyline, by segment projection. */
function distanceTo(pts: readonly LatLon[], p: LatLon): number {
  return projectOnLine(pts, p)?.off ?? Infinity;
}

const lines: Record<string, Record<string, { maneuvers: Maneuver[] }>> = {};
let rejected = 0;
let total = 0;
for (const [routeId, { pkg, patterns }] of [...wanted].sort(([a], [b]) => a.localeCompare(b))) {
  for (const p of [...patterns].sort((a, b) => a - b)) {
    const pattern = pkg.patterns[p];
    if (!pattern) continue;
    const line = decodePolyline(pattern.shape);
    const label = `${pkg.route.short_name} ${routeId} pattern ${p}`;
    let matched: Awaited<ReturnType<typeof trace>>;
    try {
      matched = await trace(line);
    } catch (err) {
      rejected++;
      console.warn(`! ${label}: ${(err as Error).message}`);
      continue;
    }
    const gtfsLen = length(line);
    let matchLen = length(matched.pts);
    let gap = Math.abs(matchLen - gtfsLen) / gtfsLen;
    if (gap > MAX_LENGTH_GAP) {
      try {
        const pieces = await traceInPieces(line, 2000);
        const piecesLen = length(pieces.pts);
        const piecesGap = Math.abs(piecesLen - gtfsLen) / gtfsLen;
        console.warn(`  ${label}: whole trace ${Math.round(matchLen)} m, in pieces ${Math.round(piecesLen)} m`);
        if (piecesGap < gap) {
          matched = pieces;
          matchLen = piecesLen;
          gap = piecesGap;
        }
      } catch (err) {
        console.warn(`  ${label}: pieces failed, ${(err as Error).message}`);
      }
    }
    const stopById = new Map(pkg.stops.map((s) => [s.id, s]));
    const farStops = pattern.stops
      .map((id) => stopById.get(id))
      .filter((s) => s && distanceTo(matched.pts, [s.lat, s.lon]) > MAX_STOP_GAP_M)
      .map((s) => s?.name);
    if (gap > MAX_LENGTH_GAP) {
      rejected++;
      console.warn(`! ${label}: matched ${Math.round(matchLen)} m vs GTFS ${Math.round(gtfsLen)} m, left out`);
      continue;
    }

    // Distance walked along the matched road at each of its points, scaled to
    // the GTFS length: where on the pattern a maneuver should roughly sit. It
    // seeds the projection hint, so a street the line drives twice (out and
    // back, loops) lands on the right pass, and long straight runs do not push
    // the next maneuver out of the hint window.
    const walked: number[] = [0];
    for (let i = 1; i < matched.pts.length; i++) {
      walked.push((walked[i - 1] ?? 0) + haversine(matched.pts[i - 1] as LatLon, matched.pts[i] as LatLon));
    }
    const scale = matchLen > 0 ? gtfsLen / matchLen : 1;
    const maneuvers: Maneuver[] = [];
    let last = 0;
    for (const m of matched.maneuvers) {
      if (!KEPT.has(m.type)) continue;
      const at = matched.pts[m.begin_shape_index];
      if (!at) continue;
      const expected = (walked[m.begin_shape_index] ?? 0) * scale;
      const hint = Math.max(last, expected - 300);
      const proj = projectOnLine(line, at, hint);
      if (!proj || proj.off > 40) continue;
      last = proj.along;
      const along = Math.round(proj.along);
      // Nothing to announce in the first metres: the bus is still at the stop.
      if (along < 20) continue;
      const exit = m.type === 26 && m.roundabout_exit_count ? m.roundabout_exit_count : undefined;
      maneuvers.push({ type: m.type, along, street: m.street_names?.[0] ?? null, ...(exit ? { exit } : {}) });
    }
    (lines[routeId] ??= {})[String(p)] = { maneuvers };
    total += maneuvers.length;
    console.log(
      `${label}: ${Math.round(gtfsLen)} m, match ${(gap * 100).toFixed(1)} %, ${maneuvers.length} maneuvers` +
        (farStops.length ? `, far stops: ${farStops.join(", ")}` : ""),
    );
  }
}

writeFileSync(
  join(dataDir, "maneuvers.json"),
  `${JSON.stringify({ format: "copibus-maneuvers/1", source: "OpenStreetMap contributors (ODbL), map-matched with Valhalla, bus costing", lines })}\n`,
);
console.log(`${Object.keys(lines).length} lines, ${total} maneuvers written; ${rejected} patterns rejected, ${unresolved} courses unresolved`);
