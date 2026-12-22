import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BANNEUX_DEPOT,
  FORECAST_S,
  clearOfTurns,
  depotVisits,
  driveSteps,
  dropContradictedTurns,
  findCourseTrip,
  parseDutyFile,
  parseLinePackage,
  secondsToTerminus,
  pointAlong,
  stopsAlong,
  versionsForDepot,
  type LatLon,
  type TurnManeuver,
} from "@copibus/core";
import shipped from "../public/data/duties.json";
import shippedTurns from "../public/data/maneuvers.json";
import { courseLeg } from "./courseLeg.ts";
import { PARKED_MS, SETTLED_MS, arrivedAt, movesOn, standing, type ChainFix } from "./driveChain.ts";

/** Every shipped service, as the driving screen cuts it into steps. */
const dir = join(__dirname, "../public/data/lines");
const packages = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => parseLinePackage(JSON.parse(readFileSync(join(dir, f), "utf8"))));
const dayOf: Record<string, string> = { NSA: "20261217", NSD: "20261217", NS3: "20261216", NT6: "20261219", NT7: "20261220", NV0: "20261222" };
const services = versionsForDepot(parseDutyFile(shipped), "Banneux").flatMap((v) => {
  const ymd = dayOf[v.id.split("-")[1] ?? ""];
  if (!ymd || v.id.endsWith("FE")) return [];
  const legs = v.entries.flatMap((e) => {
    if (e.kind !== "COM" || e.course === undefined) return [];
    const m = findCourseTrip(packages, e.course, ymd, Number(e.start.slice(0, 2)) * 3600 + Number(e.start.slice(3, 5)) * 60);
    return m.status === "found" ? [courseLeg(e.course, m)] : [];
  });
  return [{ id: v.id, steps: driveSteps(legs, { stop: BANNEUX_DEPOT, visits: depotVisits(v.entries, BANNEUX_DEPOT) }) }];
});
const courses = services.flatMap(({ id, steps }) =>
  steps.flatMap((s, index) => {
    if (s.kind !== "course") return [];
    const alongs = stopsAlong(s.leg.line, s.leg.stops);
    return [{ name: `${id} ${s.leg.course}`, steps, index, line: s.leg.line, alongs, end: alongs.at(-1) ?? 0 }];
  }),
);
const fixAt = (line: readonly LatLon[], along: number, stillMs: number): ChainFix => ({ pos: pointAlong(line, along) ?? [0, 0], along, off: 5, stillMs });
const LONG = 10 * 60_000;

describe("arriving at the terminus", () => {
  it("has every shipped course", () => expect(courses.length).toBeGreaterThan(60));

  it("counts a bus parked 40 m before the last stop as arrived, on every course (Ninane, Place, 22/12)", () => {
    for (const c of courses) {
      expect(arrivedAt(c.alongs, fixAt(c.line, c.end - 40, PARKED_MS)), c.name).toBe(true);
      expect(arrivedAt(c.alongs, fixAt(c.line, c.end - 20, 0)), c.name).toBe(true);
    }
  });

  it("never ends a course that is still under way, however long the bus stands (12/12)", () => {
    for (const c of courses) {
      // Rolling, or stopped a moment: still on its way.
      expect(arrivedAt(c.alongs, fixAt(c.line, c.end - 40, PARKED_MS - 1)), c.name).toBe(false);
      for (let left = 101; left < c.end; left += 50) expect(arrivedAt(c.alongs, fixAt(c.line, c.end - left, LONG)), `${c.name}, ${left} m left`).toBe(false);
      // At every stop but the last, also where the line passes its own terminus.
      for (const a of c.alongs.slice(0, -1)) expect(arrivedAt(c.alongs, fixAt(c.line, a, LONG)), c.name).toBe(false);
    }
  });

  it("tells the pause sooner than the screen moves on", () => {
    for (const c of courses) {
      expect(arrivedAt(c.alongs, fixAt(c.line, c.end - 40, SETTLED_MS), SETTLED_MS), c.name).toBe(true);
      expect(arrivedAt(c.alongs, fixAt(c.line, c.end - 40, SETTLED_MS - 1), SETTLED_MS), c.name).toBe(false);
    }
  });

  it("knows nothing off the line or without a place on it", () => {
    expect(arrivedAt([0, 500, 1000], { pos: [50, 5], along: 990, off: 400, stillMs: LONG })).toBe(false);
    expect(arrivedAt([0, 500, 1000], { pos: [50, 5], along: null, off: null, stillMs: LONG })).toBe(false);
  });
});

describe("a bus standing still", () => {
  const here: LatLon = [50.5726, 5.6611];
  it("keeps its time through GPS noise, and starts afresh when it moves", () => {
    const s = standing(null, here, 0, 1000);
    expect(standing(s, [here[0] + 0.0001, here[1]], 0.3, 20_000).since).toBe(1000);
    expect(standing(s, [here[0] + 0.0001, here[1]], null, 20_000).since).toBe(1000);
    expect(standing(s, here, 5, 20_000).since).toBe(20_000);
    expect(standing(s, [here[0] + 0.0005, here[1]], null, 20_000).since).toBe(20_000);
  });
});

describe("« Suivant »", () => {
  const vacation = services.find((s) => s.id === "203-NV0")?.steps ?? [];
  const at = (course: string) => vacation.findIndex((s) => s.kind === "course" && s.leg.course === course);
  const ninane = courses.find((c) => c.name === "203-NV0 65-23");

  it("goes from the 65-23 to the pause, then to the 65-40, and guides them", () => {
    const i = at("65-23");
    if (!ninane) throw new Error("65-23 missing");
    const parked = fixAt(ninane.line, ninane.end - 40, 0);
    expect(at("65-40")).toBe(i + 2);
    expect(movesOn(vacation, i, i + 1, ninane.alongs, parked)).toBe(true);
    expect(movesOn(vacation, i, i + 2, ninane.alongs, parked)).toBe(true);
    expect(movesOn(vacation, i + 1, i + 2, [], null)).toBe(true);
  });

  it("only looks ahead in the middle of a course, without a position, or beyond the next course", () => {
    for (const c of courses) {
      expect(movesOn(c.steps, c.index, c.index + 1, c.alongs, null), c.name).toBe(false);
      expect(movesOn(c.steps, c.index, c.index + 1, c.alongs, fixAt(c.line, c.end / 2, LONG)), c.name).toBe(false);
      expect(movesOn(c.steps, c.index, c.index, c.alongs, fixAt(c.line, c.end, 0)), c.name).toBe(false);
      expect(movesOn(c.steps, c.index, c.index - 1, c.alongs, fixAt(c.line, c.end, 0)), c.name).toBe(false);
    }
    expect(movesOn(vacation, at("65-23") + 1, at("65-27"), [], null)).toBe(false);
  });

  it("ends an empty run only near where it leads", () => {
    const home = vacation.findIndex((s) => s.kind === "transfer" && s.empty && s.role === "out");
    const run = vacation[home];
    if (run?.kind !== "transfer") throw new Error("empty run missing");
    const to: LatLon = [run.to.stop.lat, run.to.stop.lon];
    const from: LatLon = [run.from.stop.lat, run.from.stop.lon];
    expect(movesOn(vacation, home, home + 1, [], { pos: to, along: null, off: null, stillMs: 0 })).toBe(true);
    expect(movesOn(vacation, home, home + 1, [], { pos: from, along: null, off: null, stillMs: 0 })).toBe(false);
  });
});

describe("the pause told before the terminus", () => {
  const turnsOf = (shippedTurns as { lines: Record<string, Record<string, { maneuvers: TurnManeuver[] }>> }).lines;

  it("finds a moment clear of turns, at least a minute before the terminus, on every course with a pause", () => {
    const late: string[] = [];
    let seen = 0;
    for (const c of courses) {
      const next = c.steps[c.index + 1];
      const step = c.steps[c.index];
      if (step?.kind !== "course" || next?.kind !== "transfer" || next.empty || next.role !== "between") continue;
      seen++;
      const { leg } = step;
      const raw = leg.turns ? (turnsOf[leg.turns.routeId]?.[String(leg.turns.pattern)]?.maneuvers ?? []) : [];
      const turns = dropContradictedTurns(leg.line, [...raw].sort((a, b) => a.along - b.along));
      let told: number | null = null;
      for (let m = 0; m < c.end - 30 && told === null; m += 10) {
        const left = secondsToTerminus(leg.stops, c.alongs, m);
        if (left !== null && left <= FORECAST_S && clearOfTurns(turns, m, 12)) told = left;
      }
      if (told === null || told < 60) late.push(`${c.name}: ${told}`);
    }
    expect(seen).toBeGreaterThan(30);
    expect(late).toEqual([]);
  });
});
