/**
 * Computes the routes of the empty runs (deadheads) of every duty: from the
 * depot to the first stop, between two courses that start elsewhere, back to
 * the depot. TEC data says nothing about them, so they come from a local
 * Valhalla server (bus costing, OpenStreetMap) and stay "computed, to confirm
 * on site" unless a driver confirmed the way.
 *
 * Usage: node scripts/deadheads/generate.ts [valhalla-url]
 * Default URL http://127.0.0.1:8002. Writes apps/app/public/data/deadheads.json.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BANNEUX_DEPOT,
  BUS_COSTING_OPTIONS,
  cleanManeuvers,
  depotVisits,
  driveSteps,
  findCourseTrip,
  parseLinePackage,
  parseNetworkIndex,
  parseServiceTime,
  ringMatcher,
  roundaboutPasses,
  type DayLeg,
  type DutyVersion,
  type LinePackage,
  type StopTime,
  type TraceEdge,
} from "../../packages/core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = join(root, "apps", "app", "public", "data");
const valhalla = process.argv[2] ?? "http://127.0.0.1:8002";

/** A point the confirmed way must pass. `uturn` lets the bus turn back there. */
interface Via {
  readonly at: [number, number];
  readonly uturn?: boolean;
}

/** A driving tip spoken with one maneuver, found by its Valhalla type and street. */
interface Tip {
  readonly type: number;
  readonly street: string;
  readonly tip: string;
}

/** Ways a driver confirmed. Keyed "fromStopId>toStopId". */
const CONFIRMED: Record<string, { note: string; via?: readonly Via[]; tips?: readonly Tip[] }> = {
  // Chênée Pont → Sprimont Fond Leval, pole Rue Joseph Potier: E25 exit 45
  // Sprimont/Banneux then N678, arriving on the right side of the pole.
  // Colleagues wait a little before the pole during the pause.
  "gs:tec:Lcepont2>gs:tec:LSpfond4": { note: "Par l'E25, sortie 45 Sprimont/Banneux, puis la N678. Attente conseillée avant l'arrêt." },
  // 204 NSA, after the 389-2 school course (Thierry, 19/12, annotated captures):
  // U-turn on Route de Soiron (reversing into Rue Froidbermont), back down the
  // N604, left on the N61, hairpin right into Rue de la Gare by Nessonvaux
  // station, up towards Trasenster, then the same road through Banneux Église.
  "gs:tec:LNEec--2>gs:tec:LAYgare1": {
    note: "Demi-tour Route de Soiron (marche arrière Rue Froidbermont), N604, à gauche N61, à droite Rue de la Gare, épingle serrée Rue Heid-Mawet (au pas, à gauche de ta voie, braque tard et à fond), vers Trasenster, puis Banneux Église.",
    via: [
      // The U-turn point, at the Rue Froidbermont junction.
      { at: [50.58016, 5.75517], uturn: true },
      // Rue de la Gare, just past the hairpin.
      { at: [50.5722, 5.7405] },
      // Banneux Église, on the Place du Village edge: the stop pole itself
      // snaps to a side way that forced a U-turn through the village.
      { at: [50.541387, 5.739173] },
    ],
    tips: [
      {
        // The tight right hairpin where Rue de la Gare becomes Rue Heid-Mawet
        // (about 110 degrees in 50 m, uphill). General advice for a 12 m bus,
        // not yet checked by Thierry on site. Its far call comes just after
        // the turn off the N61, early enough to slow down.
        type: 9,
        street: "Rue Heid-Mawet",
        tip: "Épingle serrée à droite : arrive au pas, tiens-toi à gauche de ta voie, avance jusqu'à ce que ton siège dépasse le sommet du virage, puis braque à fond. Rétro droit pour les roues arrière, rétro gauche pour l'arrière qui déborde.",
      },
    ],
  },
};

interface Maneuver {
  readonly type: number;
  readonly instruction: string;
  readonly street: string | null;
  /** Roundabout exit number, on a roundabout entry (type 26). */
  readonly exit?: number;
  /** Metres from the start of the run where the maneuver happens. */
  readonly along: number;
  /** A driver's tip for a hard spot, spoken with the maneuver's first call. */
  readonly tip?: string;
}

interface Deadhead {
  readonly from: string;
  readonly to: string;
  readonly status: "confirmed" | "computed";
  readonly note: string | null;
  /** Encoded polyline, precision 6. */
  readonly polyline: string;
  readonly length_m: number;
  readonly maneuvers: readonly Maneuver[];
}

const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), "utf8"));

const index = parseNetworkIndex(readJson("index.json"));
const packages: LinePackage[] = index.lines.map((l) => parseLinePackage(readJson(l.file)));
const versions = (readJson("duties.json") as { versions: DutyVersion[] }).versions;

/** Every date of the feed from today on, as YYYYMMDD: courses resolve per date. */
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

const pairs = new Map<string, { from: StopTime; to: StopTime }>();
for (const version of versions) {
  const dates = version.date ? [version.date] : feedDates();
  for (const ymd of dates) {
    const legs: DayLeg[] = [];
    let complete = true;
    for (const e of version.entries) {
      if (e.kind !== "COM" || !e.course) continue;
      const match = findCourseTrip(packages, e.course, ymd, parseServiceTime(e.start));
      if (match.status !== "found") {
        complete = false;
        break;
      }
      legs.push({ course: e.course, title: e.course, line: [], stops: match.trip.times });
    }
    if (!complete || legs.length === 0) continue;
    for (const step of driveSteps(legs, { stop: BANNEUX_DEPOT, visits: depotVisits(version.entries) })) {
      if (step.kind !== "transfer" || step.from.stop.id === step.to.stop.id) continue;
      pairs.set(`${step.from.stop.id}>${step.to.stop.id}`, { from: step.from, to: step.to });
    }
  }
}

interface ValhallaManeuver {
  type: number;
  instruction: string;
  street_names?: string[];
  roundabout_exit_count?: number;
  begin_shape_index: number;
}

function decode6(s: string): [number, number][] {
  const pts: [number, number][] = [];
  let i = 0;
  let lat = 0;
  let lon = 0;
  while (i < s.length) {
    for (const which of [0, 1]) {
      let shift = 0;
      let result = 0;
      let b: number;
      do {
        b = s.charCodeAt(i++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d;
      else lon += d;
    }
    pts.push([lat / 1e6, lon / 1e6]);
  }
  return pts;
}

function haversine(a: [number, number], b: [number, number]): number {
  const r = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(h));
}

async function route(from: StopTime, to: StopTime, via: readonly Via[]): Promise<{ shape: string; maneuvers: ValhallaManeuver[] }> {
  // A bus stop or a depot is never on a motorway, but some sit right under one
  // (Remouchamps Gare is below the E25 viaduct). Without this filter Valhalla
  // snaps them to the motorway and routes a long detour through the next exit.
  // Via points are left free: a confirmed route may well pass a motorway exit.
  const offMotorway = { max_road_class: "trunk" };
  const locations = [
    { lat: from.stop.lat, lon: from.stop.lon, type: "break", search_filter: offMotorway },
    // "through" forbids turning back at the point, "via" allows it; never
    // "break": only the first leg is read.
    ...via.map(({ at: [lat, lon], uturn }) => ({ lat, lon, type: uturn ? "via" : "through" })),
    { lat: to.stop.lat, lon: to.stop.lon, type: "break", search_filter: offMotorway },
  ];
  const body = { locations, costing: "bus", costing_options: BUS_COSTING_OPTIONS, directions_options: { units: "kilometers", language: "fr-FR" } };
  const res = await fetch(`${valhalla}/route`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Valhalla HTTP ${res.status} for ${from.stop.id}>${to.stop.id}`);
  const json = (await res.json()) as { trip: { legs: { shape: string; maneuvers: ValhallaManeuver[] }[] } };
  const [leg] = json.trip.legs;
  if (!leg) throw new Error(`No route for ${from.stop.id}>${to.stop.id}`);
  return leg;
}

/** A roundabout maneuver takes the exit of the ring entered this close to it. */
const MAX_RING_GAP_M = 30;

/** One drive through a roundabout, located by where the bus enters the ring. */
interface Ring {
  readonly at: [number, number];
  readonly exit: number | undefined;
}

/**
 * Counts roundabout exits on the routed shape with `trace_attributes`, which
 * names each arm met on the ring. Valhalla's own `roundabout_exit_count`
 * counts private driveways too; `roundaboutPasses` does not.
 */
async function rings(shape: string): Promise<Ring[]> {
  const body = {
    encoded_polyline: shape,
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
  const pts = decode6(json.shape);
  const out: Ring[] = [];
  for (const pass of roundaboutPasses(json.edges)) {
    const at = pts[pass.entryShapeIndex];
    if (at) out.push({ at, exit: pass.exit });
  }
  return out;
}

/** Roundabout maneuvers whose exit could not be recounted: kept out of the data. */
const unmatched: string[] = [];

// A deadhead much longer than the straight line is suspect (wrong snap, forced
// detour): list them so a human checks the map before shipping.
const DETOUR_RATIO = 2;
const suspects: string[] = [];

const out: Record<string, Deadhead> = {};
for (const [key, { from, to }] of [...pairs].sort(([a], [b]) => a.localeCompare(b))) {
  const confirmed = CONFIRMED[key];
  const tipsUsed = new Set<Tip>();
  const leg = await route(from, to, confirmed?.via ?? []);
  const pts = decode6(leg.shape);
  const nextRing = ringMatcher(await rings(leg.shape), MAX_RING_GAP_M);
  const cumulative = [0];
  for (let i = 1; i < pts.length; i++) cumulative.push((cumulative[i - 1] ?? 0) + haversine(pts[i - 1] as [number, number], pts[i] as [number, number]));
  const routed: Maneuver[] = leg.maneuvers.map((m) => {
    let exit: number | undefined;
    if (m.type === 26) {
      const at = pts[m.begin_shape_index];
      const ring = at ? nextRing(at) : undefined;
      exit = ring?.exit;
      if (exit === undefined) unmatched.push(`${key} at ${Math.round(cumulative[m.begin_shape_index] ?? 0)} m (Valhalla said ${m.roundabout_exit_count ?? "?"})`);
      else if (exit !== m.roundabout_exit_count) console.log(`  ~ ${key}: roundabout exit ${m.roundabout_exit_count ?? "?"} -> ${exit}`);
    }
    const street = m.street_names?.[0] ?? null;
    const tip = confirmed?.tips?.find((t) => t.type === m.type && t.street === street);
    if (tip) tipsUsed.add(tip);
    return {
      type: m.type,
      instruction: m.instruction,
      street,
      ...(exit !== undefined ? { exit } : {}),
      along: Math.round(cumulative[m.begin_shape_index] ?? 0),
      ...(tip ? { tip: tip.tip } : {}),
    };
  });
  // Same cleaning as the courses: a jog across a road said as "à gauche, puis
  // à droite" goes, a U-turn is said as such (see maneuverClean.ts).
  const cleaned = cleanManeuvers(pts, routed, { uTurns: false });
  for (const c of cleaned.changes) console.log(`  ~ ${key}: ${c}`);
  out[key] = {
    from: from.stop.id,
    to: to.stop.id,
    status: confirmed ? "confirmed" : "computed",
    note: confirmed?.note ?? null,
    polyline: leg.shape,
    length_m: Math.round(cumulative[cumulative.length - 1] ?? 0),
    maneuvers: cleaned.maneuvers as Maneuver[],
  };
  for (const tip of confirmed?.tips ?? []) {
    if (!tipsUsed.has(tip)) throw new Error(`${key}: no maneuver type ${tip.type} on ${tip.street} for its tip; the route changed?`);
  }
  const straight = haversine([from.stop.lat, from.stop.lon], [to.stop.lat, to.stop.lon]);
  const ratio = straight > 500 ? out[key].length_m / straight : 1;
  if (!confirmed && ratio > DETOUR_RATIO) suspects.push(`${key} (${from.stop.name} → ${to.stop.name}): ${out[key].length_m} m for ${Math.round(straight)} m straight, ×${ratio.toFixed(1)}`);
  console.log(`${key} ${from.stop.name} → ${to.stop.name}: ${out[key].length_m} m, ${out[key].maneuvers.length} maneuvers${confirmed ? " (confirmed)" : ""}`);
}

writeFileSync(
  join(dataDir, "deadheads.json"),
  `${JSON.stringify({ format: "copibus-deadheads/1", source: "OpenStreetMap contributors (ODbL), routed with Valhalla, bus costing with bus dimensions", deadheads: out }, null, 1)}\n`,
);
console.log(`${Object.keys(out).length} deadheads written`);
if (unmatched.length > 0) {
  console.warn(`\n${unmatched.length} roundabout(s) without a recounted exit, announced without a number:`);
  for (const line of unmatched) console.warn(`  ${line}`);
}
if (suspects.length > 0) {
  console.warn(`\n${suspects.length} suspect detour(s), check them on a map:`);
  for (const line of suspects) console.warn(`  ${line}`);
}
