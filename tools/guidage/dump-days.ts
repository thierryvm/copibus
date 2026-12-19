/**
 * Dumps, for every duty version of the catalogue, the day exactly as the drive
 * screen builds it: courses (GTFS shape + maneuvers.json key) and empty runs
 * (deadheads.json key), in order. Input of the guidance audit (audit.py).
 *
 * Usage: node tools/guidage/dump-days.ts > data/raw/guidage/days.json
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  BANNEUX_DEPOT,
  decodePolyline,
  turnCall,
  type TurnManeuver,
  depotVisits,
  driveSteps,
  coursesRunAsSheet,
  findCourseTrip,
  isoWeekdayOfYmd,
  parseLinePackage,
  parseNetworkIndex,
  parseServiceTime,
  type DayLeg,
  type DutyVersion,
  type LinePackage,
} from "../../packages/core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = join(root, "apps", "app", "public", "data");
const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), "utf8"));
const index = parseNetworkIndex(readJson("index.json"));
const packages: LinePackage[] = index.lines.map((l) => parseLinePackage(readJson(l.file)));
const versions = (readJson("duties.json") as { versions: DutyVersion[] }).versions;
const maneuvers = (readJson("maneuvers.json") as { lines: Record<string, Record<string, { maneuvers: TurnManeuver[] }>> }).lines;
const deadheads = (readJson("deadheads.json") as { deadheads: Record<string, { status: string; polyline: string; maneuvers: TurnManeuver[] }> }).deadheads;

function lineLength(pts: readonly [number, number][]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1] as [number, number], pts[i] as [number, number]];
    const r = 6371008.8, rad = Math.PI / 180;
    const h = Math.sin(((b[0] - a[0]) * rad) / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(((b[1] - a[1]) * rad) / 2) ** 2;
    total += 2 * r * Math.asin(Math.sqrt(h));
  }
  return total;
}

/** Every call Ève makes on a leg, driving it from end to end in 5 m steps (the app's own turnCall). */
function calls(turns: readonly TurnManeuver[] | undefined, length: number): { along: number; key: string; text: string }[] {
  if (!turns?.length) return [];
  const said = new Set<string>();
  const out: { along: number; key: string; text: string }[] = [];
  for (let a = 0; a <= length + 20; a += 5) {
    for (;;) {
      const c = turnCall(turns, a, said);
      if (!c) break;
      for (const k of [c.key, ...c.covers]) said.add(k);
      out.push({ along: a, key: c.key, text: c.text });
    }
  }
  return out;
}

function feedDates(): string[] {
  const out: string[] = [];
  const s = index.source.feed_start;
  const d = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
  for (let i = 0; i < 90; i++) {
    const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
    if (ymd > index.source.feed_end) break;
    out.push(ymd);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

type Leg = DayLeg & { routeId: string; pattern: number; shape: string; headsign: string };
const days: unknown[] = [];
for (const version of versions) {
  let picked: { ymd: string; legs: Leg[] } | null = null;
  for (const ymd of version.date ? [version.date] : feedDates()) {
    // Same day kind as the sheet, every course leaving at the sheet's minute.
    if (!version.days.includes(isoWeekdayOfYmd(ymd)) || !coursesRunAsSheet(version, packages, ymd)) continue;
    const legs: Leg[] = [];
    let ok = true;
    for (const e of version.entries) {
      if (e.kind !== "COM" || !e.course) continue;
      const m = findCourseTrip(packages, e.course, ymd, parseServiceTime(e.start));
      if (m.status !== "found") {
        ok = false;
        break;
      }
      const pattern = m.pkg.patterns[m.trip.pattern];
      legs.push({ course: e.course, title: e.course, line: [], stops: m.trip.times, routeId: m.pkg.route.id, pattern: m.trip.pattern, shape: pattern?.shape ?? "", headsign: m.trip.headsign ?? "" });
    }
    if (ok && legs.length > 0) {
      picked = { ymd, legs };
      break;
    }
  }
  if (!picked) {
    days.push({ version: version.id, error: "no date where every course resolves" });
    continue;
  }
  const depotStop = version.depot === "Sprimont" ? undefined : BANNEUX_DEPOT;
  const visits = depotVisits(version.entries, depotStop);
  const steps = driveSteps(picked.legs, { stop: depotStop ?? BANNEUX_DEPOT, visits });
  days.push({
    version: version.id,
    ymd: picked.ymd,
    steps: steps.map((s) => {
      if (s.kind === "course") {
        const l = s.leg;
        return {
          kind: "course",
          course: l.course,
          routeId: l.routeId,
          pattern: l.pattern,
          headsign: l.headsign,
          line: decodePolyline(l.shape),
          maneuvers: maneuvers[l.routeId]?.[String(l.pattern)]?.maneuvers ?? null,
          calls: calls(maneuvers[l.routeId]?.[String(l.pattern)]?.maneuvers, lineLength(decodePolyline(l.shape))),
          stops: l.stops.map((t) => ({ id: t.stop.id, name: t.stop.name, lat: t.stop.lat, lon: t.stop.lon, dist_m: t.dist_m, time: t.departure })),
        };
      }
      if (s.kind === "transfer") {
        const key = `${s.from.stop.id}>${s.to.stop.id}`;
        const d = deadheads[key];
        const line = d ? decodePolyline(d.polyline, 6) : null;
        return {
          kind: "transfer",
          key,
          from: s.from.stop.name,
          to: s.to.stop.name,
          role: s.role,
          empty: s.empty,
          start: s.start,
          status: d?.status ?? null,
          line,
          maneuvers: d?.maneuvers ?? null,
          calls: line ? calls(d?.maneuvers, lineLength(line)) : [],
        };
      }
      if (s.kind === "depot") return { kind: "depot", phase: s.phase, at: s.at.stop.name };
      return { kind: "end", at: s.at?.stop.name ?? null };
    }),
  });
}
process.stdout.write(`${JSON.stringify({ days }, null, 1)}\n`);
