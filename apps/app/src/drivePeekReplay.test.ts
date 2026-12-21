import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BANNEUX_DEPOT,
  OFF_ROUTE_M,
  decodePolyline,
  depotVisits,
  driveSteps,
  findCourseTrip,
  headingAlong,
  lineLength,
  parseDutyFile,
  parseLinePackage,
  pointAlong,
  versionsForDepot,
  type LatLon,
} from "@copibus/core";
import shippedDeadheads from "../public/data/deadheads.json";
import shipped from "../public/data/duties.json";
import { courseLeg } from "./courseLeg.ts";
import { PEEK_MS, backToGuidance, placeOnLine, regainsCourse, type PeekFix } from "./drivePeek.ts";

/**
 * Every empty run that follows a course in the shipped services, driven with a noisy GPS. On
 * 21/12, after "Suivant", 31 of 34 made Ève go back to the finished course and stay silent.
 */
const dir = join(__dirname, "../public/data/lines");
const packages = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => parseLinePackage(JSON.parse(readFileSync(join(dir, f), "utf8"))));
const roads = shippedDeadheads.deadheads as Record<string, { polyline?: string }>;
const dayOf: Record<string, string> = { NSA: "20261217", NSD: "20261217", NS3: "20261216", NT6: "20261219", NT7: "20261220", NV0: "20261222" };
const STEP_M = 40;
const NOISE_M = 12;

const runs = versionsForDepot(parseDutyFile(shipped), "Banneux").flatMap((v) => {
  const ymd = dayOf[v.id.split("-")[1] ?? ""];
  if (!ymd || v.id.endsWith("FE")) return [];
  const legs = v.entries.flatMap((e) => {
    if (e.kind !== "COM" || e.course === undefined) return [];
    const m = findCourseTrip(packages, e.course, ymd, Number(e.start.slice(0, 2)) * 3600 + Number(e.start.slice(3, 5)) * 60);
    return m.status === "found" ? [courseLeg(e.course, m)] : [];
  });
  const steps = driveSteps(legs, { stop: BANNEUX_DEPOT, visits: depotVisits(v.entries, BANNEUX_DEPOT) });
  return steps.flatMap((s, i) => {
    const next = steps[i + 1];
    if (s.kind !== "course" || next?.kind !== "transfer") return [];
    const polyline = roads[`${next.from.stop.id}>${next.to.stop.id}`]?.polyline;
    const road = polyline ? decodePolyline(polyline, 6) : [];
    return lineLength(road) < 400 ? [] : [{ name: `${v.id} ${s.leg.course}`, course: s.leg.line, road }];
  });
});

let seed = 7;
const rnd = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
function busAt(line: readonly LatLon[], along: number): PeekFix {
  const p = pointAlong(line, along) ?? [0, 0];
  const a = rnd() * 2 * Math.PI;
  const r = rnd() * NOISE_M;
  return { pos: [p[0] + (r * Math.cos(a)) / 110_574, p[1] + (r * Math.sin(a)) / 70_000], speed: 10, heading: headingAlong(line, along) };
}
const along = (from: number, to: number) => Array.from({ length: Math.max(0, Math.ceil((to - from) / STEP_M)) }, (_, i) => from + i * STEP_M);

describe("« Suivant », every shipped course followed by an empty run", () => {
  it("has them all", () => expect(runs.length).toBeGreaterThanOrEqual(34));

  it("never goes back to the finished course, and does come back to the empty run", () => {
    const wrong: string[] = [];
    const silent: string[] = [];
    for (const { name, course, road } of runs) {
      const total = lineLength(road);
      const fixes = along(0, total).map((m) => busAt(road, m));
      if (fixes.some((f) => backToGuidance(f, course, PEEK_MS, true))) wrong.push(name);
      // The clock has moved on: the empty run is the step under way, looked away from by mistake.
      if (!fixes.slice(0, 5).some((f) => backToGuidance(f, road, PEEK_MS))) silent.push(name);
    }
    expect(wrong).toEqual([]);
    expect(silent).toEqual([]);
  });

  it("takes the guidance back within 200 m, wherever « Suivant » was touched on the course", () => {
    const silent: string[] = [];
    for (const { name, course } of runs) {
      const total = lineLength(course);
      for (let from = 0; from < total - 600; from += 500) {
        if (!along(from, from + 200).some((m) => backToGuidance(busAt(course, m), course, PEEK_MS))) silent.push(`${name} at ${from} m`);
      }
    }
    expect(silent).toEqual([]);
  });

  it("finds a late course again after a long loss of GPS, never from the empty run back", () => {
    const lost: string[] = [];
    const wrong: string[] = [];
    for (const { name, course, road } of runs) {
      const total = lineLength(course);
      const leftAt = total * 0.3;
      const later = along(total * 0.7, total * 0.7 + 200);
      if (!later.some((m) => regainsCourse(busAt(course, m), course, leftAt, road))) lost.push(name);
      // The school line 389 drives one street twice the same way: after such a loss the pass is a
      // guess, put right further on. Every other course is placed at once.
      let track = { along: leftAt, time: 0 };
      let off = Infinity;
      const settled = name.includes("389-") ? 1800 : 0;
      for (let m = 0; m <= settled; m += 10) {
        const now = 600_000 + m * 100;
        const fix = busAt(course, total * 0.7 + m);
        const placed = placeOnLine(course, fix.pos, track, fix.heading, 8, now);
        if (placed && placed.off <= OFF_ROUTE_M) track = { along: placed.along, time: now };
        off = Math.abs(track.along - total * 0.7 - m);
      }
      if (off > 60) lost.push(`${name} (placed)`);
      if (along(0, lineLength(road)).some((m) => regainsCourse(busAt(road, m), course, leftAt, road))) wrong.push(name);
    }
    expect(lost).toEqual([]);
    expect(wrong).toEqual([]);
  });
});
