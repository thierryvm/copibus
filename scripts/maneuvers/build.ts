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
  BUS_COSTING_OPTIONS,
  blendRoad,
  simplifyRoad,
  cleanManeuvers,
  encodePolyline,
  roadSteps,
  decodePolyline,
  findCourseTrip,
  haversine,
  parseLinePackage,
  parseNetworkIndex,
  parseServiceTime,
  projectOnLine,
  ringMatcher,
  roundaboutPasses,
  type DutyVersion,
  type LatLon,
  type LinePackage,
  type TraceEdge,
  type TraceIntersectingEdge,
} from "../../packages/core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = join(root, "apps", "app", "public", "data");
const valhalla = process.argv[2] ?? "http://127.0.0.1:8002";

/** Valhalla maneuver types worth a voice announcement. */
const KEPT = new Set([9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20, 21, 23, 24, 26]);
/** A match whose length differs from the GTFS pattern by more is rejected. */
const MAX_LENGTH_GAP = 0.1;
/** A stop farther than this from the matched road flags the match. */
const MAX_STOP_GAP_M = 60;
/** A roundabout maneuver takes the exit of the ring entered this close to it. */
const MAX_RING_GAP_M = 30;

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

/** One drive through a roundabout, located by where the bus enters the ring. */
interface Ring {
  readonly at: LatLon;
  readonly exit: number | undefined;
  readonly skipped: readonly TraceIntersectingEdge[];
}

interface Traced {
  pts: LatLon[];
  maneuvers: ValhallaManeuver[];
  rings: Ring[];
}

/**
 * Counts roundabout exits on the same shape with `trace_attributes`, which
 * names each arm met on the ring. Valhalla's own `roundabout_exit_count`
 * counts private driveways too; `roundaboutPasses` does not.
 */
async function rings(line: readonly LatLon[]): Promise<Ring[]> {
  const body = {
    shape: line.map(([lat, lon]) => ({ lat, lon })),
    costing: "bus",
    costing_options: BUS_COSTING_OPTIONS,
    shape_match: "map_snap",
    filters: {
      attributes: [
        "shape",
        "edge.roundabout",
        "edge.begin_shape_index",
        "edge.end_shape_index",
        "edge.use",
        "edge.way_id",
        "node.intersecting_edge.driveability",
        "node.intersecting_edge.use",
        "node.intersecting_edge.road_class",
        "node.intersecting_edge.begin_heading",
      ],
      action: "include",
    },
  };
  const res = await fetch(`${valhalla}/trace_attributes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Valhalla trace_attributes HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = (await res.json()) as { shape: string; edges: TraceEdge[] };
  const shape = decode6(json.shape);
  const out: Ring[] = [];
  for (const pass of roundaboutPasses(json.edges)) {
    const at = shape[pass.entryShapeIndex];
    if (at) out.push({ at, exit: pass.exit, skipped: pass.skipped });
  }
  return out;
}

async function trace(line: readonly LatLon[]): Promise<Traced> {
  const body = {
    shape: line.map(([lat, lon]) => ({ lat, lon })),
    costing: "bus",
    costing_options: BUS_COSTING_OPTIONS,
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
  return { pts, maneuvers, rings: await rings(line) };
}

/**
 * Traces the line in pieces of about `pieceM` metres. Valhalla sometimes gives
 * up halfway on a long trace (a gap in the map, a one-way it will not take);
 * pieces keep such a hiccup local instead of truncating the whole pattern.
 */
async function traceInPieces(line: readonly LatLon[], pieceM: number): Promise<Traced> {
  const pts: LatLon[] = [];
  const maneuvers: ValhallaManeuver[] = [];
  const found: Ring[] = [];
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
    found.push(...part.rings);
    start = end;
  }
  return { pts, maneuvers, rings: found };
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

const lines: Record<string, Record<string, { maneuvers: Maneuver[]; road?: { polyline: string; steps: number[] } }>> = {};
/** Share of the drawn road that falls back on the GTFS shape, per pattern (a high share deserves a look). */
const roadFallback: string[] = [];
/** Roundabout audit: one line per distinct ring position and exit change. */
const audit = new Map<string, string>();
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
    // Rings pair with roundabout maneuvers in route order, and every
    // roundabout maneuver takes its ring before any filter below, so a dropped
    // maneuver cannot shift the next one onto the wrong pass.
    const nextRing = ringMatcher(matched.rings, MAX_RING_GAP_M);
    for (const m of matched.maneuvers) {
      if (!KEPT.has(m.type)) continue;
      const at = matched.pts[m.begin_shape_index];
      if (!at) continue;
      const ring = m.type === 26 ? nextRing(at) : undefined;
      const expected = (walked[m.begin_shape_index] ?? 0) * scale;
      const hint = Math.max(last, expected - 300);
      const proj = projectOnLine(line, at, hint);
      if (!proj || proj.off > 40) continue;
      last = proj.along;
      const along = Math.round(proj.along);
      // Nothing to announce in the first metres: the bus is still at the stop.
      if (along < 20) continue;
      let exit: number | undefined;
      if (m.type === 26) {
        exit = ring?.exit;
        const was = m.roundabout_exit_count;
        const skipped = ring?.skipped.map((x) => `${x.use ?? "?"}/${x.road_class ?? "?"}`).join(",") ?? "";
        const key = `${at[0].toFixed(5)},${at[1].toFixed(5)} ${was ?? "-"}->${exit ?? "-"}`;
        if (was !== exit || skipped || (exit ?? 0) >= 3) {
          audit.set(key, `${pkg.route.short_name} p${p} @${Math.round(proj.along)} m ${m.street_names?.[0] ?? ""}: valhalla ${was ?? "-"} -> ${exit ?? "none"}${ring ? "" : " (no ring found)"}${skipped ? `, skipped ${skipped}` : ""}`);
        }
      }
      maneuvers.push({ type: m.type, along, street: m.street_names?.[0] ?? null, ...(exit ? { exit } : {}) });
    }
    // Valhalla's order is the driving order: the cleaning moves a maneuver
    // projected onto the wrong pass, drops zigzags and turns the line
    // contradicts, and says U-turns as such (see maneuverClean.ts).
    const cleaned = cleanManeuvers(line, maneuvers);
    for (const c of cleaned.changes) console.log(`  ~ ${label}: ${c}`);
    // The road the map draws: the matched streets, laid on the GTFS shape
    // (see road.ts). Where the match strays, the GTFS shape is drawn instead.
    const road = simplifyRoad(blendRoad(line, matched.pts));
    const fromGtfs = road.pts.filter((pt) => line.some((g) => g[0] === pt[0] && g[1] === pt[1])).length;
    const share = road.pts.length > 0 ? fromGtfs / road.pts.length : 1;
    if (share > 0.2) roadFallback.push(`${label}: ${(share * 100).toFixed(0)} % of the drawn road from GTFS`);
    (lines[routeId] ??= {})[String(p)] = {
      maneuvers: cleaned.maneuvers,
      road: { polyline: encodePolyline(road.pts, 6), steps: roadSteps(road.along) },
    };
    total += cleaned.maneuvers.length;
    console.log(
      `${label}: ${Math.round(gtfsLen)} m, match ${(gap * 100).toFixed(1)} %, ${maneuvers.length} maneuvers` +
        (farStops.length ? `, far stops: ${farStops.join(", ")}` : ""),
    );
  }
}

writeFileSync(
  join(dataDir, "maneuvers.json"),
  `${JSON.stringify({ format: "copibus-maneuvers/1", source: "OpenStreetMap contributors (ODbL), map-matched with Valhalla, bus costing with bus dimensions", lines })}\n`,
);
console.log(`\nRoundabout audit (${audit.size} positions):`);
for (const [key, text] of [...audit].sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${key}  ${text}`);
console.log(`\nRoads drawn mostly from GTFS (${roadFallback.length}):`);
for (const r of roadFallback) console.log(`  ${r}`);
console.log(`${Object.keys(lines).length} lines, ${total} maneuvers written; ${rejected} patterns rejected, ${unresolved} courses unresolved`);
