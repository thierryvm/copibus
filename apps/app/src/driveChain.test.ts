import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BANNEUX_DEPOT,
  PAUSE_SAID_MAX_M,
  PAUSE_SAID_MIN_M,
  depotVisits,
  driveSteps,
  dropContradictedTurns,
  findCourseTrip,
  parseDutyFile,
  parseLinePackage,
  pauseFitsAt,
  pauseSaidAt,
  pointAlong,
  stopsAlong,
  versionsForDepot,
  type LatLon,
  type TurnManeuver,
} from "@copibus/core";
import shipped from "../public/data/duties.json";
import shippedTurns from "../public/data/maneuvers.json";
import { courseLeg } from "./courseLeg.ts";
import { stepBrief } from "./driveBrief.ts";
import { PARKED_MS, QUEUE_MS, SETTLED_MS, arrivedAt, followedStep, movesOn, pullsIn, standing, type ChainFix } from "./driveChain.ts";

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
const turnsOf = (shippedTurns as { lines: Record<string, Record<string, { maneuvers: TurnManeuver[] }>> }).lines;
const courses = services.flatMap(({ id, steps }) =>
  steps.flatMap((s, index) => {
    if (s.kind !== "course") return [];
    const alongs = stopsAlong(s.leg.line, s.leg.stops);
    const raw = s.leg.turns ? (turnsOf[s.leg.turns.routeId]?.[String(s.leg.turns.pattern)]?.maneuvers ?? []) : [];
    const turns = dropContradictedTurns(s.leg.line, [...raw].sort((x, y) => x.along - y.along));
    return [{ name: `${id} ${s.leg.course}`, steps, index, line: s.leg.line, alongs, end: alongs.at(-1) ?? 0, turns }];
  }),
);
const fixAt = (line: readonly LatLon[], along: number, stillMs: number): ChainFix => ({ pos: pointAlong(line, along) ?? [0, 0], along, off: 5, stillMs });
const LONG = 10 * 60_000;

describe("arriving at the terminus", () => {
  it("has every shipped course", () => expect(courses.length).toBeGreaterThan(60));

  const lastTurnAhead = (c: (typeof courses)[number], left: number) => c.turns.some((t) => t.along > c.end - left && t.along <= c.end);

  it("counts a bus parked 40 m before the last stop as arrived, on every course (Ninane, Place, 22/12)", () => {
    expect(courses.some((c) => c.name === "203-NV0 65-23" && !lastTurnAhead(c, 40))).toBe(true);
    for (const c of courses) {
      const parked = (stillMs: number) => arrivedAt(c.alongs, fixAt(c.line, c.end - 40, stillMs), c.turns);
      expect(parked(PARKED_MS), c.name).toBe(!lastTurnAhead(c, 40));
      expect(parked(PARKED_MS - 1), c.name).toBe(false);
      expect(parked(QUEUE_MS), c.name).toBe(true);
    }
  });

  it("keeps the course to the very last metres, and ends it once the bus stops there (Aywaille Gare, 24/12)", () => {
    for (const c of courses) {
      for (const left of [30, 20, 10, 0]) {
        expect(arrivedAt(c.alongs, fixAt(c.line, c.end - left, 0), c.turns), `${c.name}, ${left} m left`).toBe(false);
        expect(arrivedAt(c.alongs, fixAt(c.line, c.end - left, SETTLED_MS), c.turns), `${c.name}, ${left} m left`).toBe(true);
      }
    }
  });

  it("does not take a light or a queue on the last bends for the terminus (Aywaille Gare, 24/12)", () => {
    const aywaille = courses.find((c) => c.name === "202-NV0 64-11");
    if (!aywaille) throw new Error("64-11 missing");
    for (const left of [97, 90, 75, 62]) expect(arrivedAt(aywaille.alongs, fixAt(aywaille.line, aywaille.end - left, 60_000), aywaille.turns), `${left} m left`).toBe(false);
    for (const c of courses) expect(arrivedAt(c.alongs, fixAt(c.line, c.end - 90, QUEUE_MS - 1), c.turns), c.name).toBe(false);
  });

  it("ends the course of a bus that drives past its last stop without stopping", () => {
    for (const c of courses) {
      expect(arrivedAt(c.alongs, { ...fixAt(c.line, c.end, 0), off: 25 }, c.turns), c.name).toBe(true);
      expect(arrivedAt(c.alongs, { ...fixAt(c.line, c.end - 20, 0), off: 25 }, c.turns), c.name).toBe(false);
    }
  });

  it("never ends a course that is still under way, however long the bus stands (12/12)", () => {
    for (const c of courses) {
      for (let left = 101; left < c.end; left += 50) expect(arrivedAt(c.alongs, fixAt(c.line, c.end - left, LONG), c.turns), `${c.name}, ${left} m left`).toBe(false);
      // At every stop but the last, also where the line passes its own terminus.
      for (const a of c.alongs.slice(0, -1)) expect(arrivedAt(c.alongs, fixAt(c.line, a, LONG), c.turns), c.name).toBe(false);
    }
  });

  it("tells the pause sooner than the screen moves on, but not before a last turn", () => {
    for (const c of courses) {
      const at = (stillMs: number) => pullsIn(c.alongs, fixAt(c.line, c.end - 40, stillMs), c.turns);
      expect(at(SETTLED_MS), c.name).toBe(!lastTurnAhead(c, 40));
      expect(at(SETTLED_MS - 1), c.name).toBe(false);
      expect(pullsIn(c.alongs, fixAt(c.line, c.end - 90, LONG), c.turns), c.name).toBe(false);
    }
  });

  it("knows nothing off the line or without a place on it", () => {
    expect(arrivedAt([0, 500, 1000], { pos: [50, 5], along: 990, off: 400, stillMs: LONG }, [])).toBe(false);
    expect(arrivedAt([0, 500, 1000], { pos: [50, 5], along: null, off: null, stillMs: LONG }, [])).toBe(false);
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
  const paused = courses.flatMap((c) => {
    const next = c.steps[c.index + 1];
    const step = c.steps[c.index];
    if (step?.kind !== "course" || next?.kind !== "transfer" || next.empty || next.role !== "between") return [];
    return [{ ...c, stops: step.leg.stops, at: pauseSaidAt(step.leg.stops, c.alongs, c.turns) ?? -1 }];
  });

  it("is told in the last 600 m, clear of turns, on every course with a pause", () => {
    expect(paused.length).toBeGreaterThan(30);
    for (const c of paused) {
      expect(c.end - c.at, c.name).toBeLessThanOrEqual(PAUSE_SAID_MAX_M);
      expect(c.end - c.at, c.name).toBeGreaterThanOrEqual(PAUSE_SAID_MIN_M);
      expect(pauseFitsAt(c.turns, c.at), c.name).toBe(true);
    }
  });

  it("waits until the Place Général Leman is well behind on the way to the Guillemins (22/12)", () => {
    const guillemins = paused.filter((c) => c.stops.at(-2)?.stop.name.includes("Général Leman"));
    expect(guillemins.length).toBeGreaterThan(3);
    for (const c of guillemins) expect(c.at - (c.alongs.at(-2) ?? 0), c.name).toBeGreaterThan(400);
  });
});

describe("« Revenir à l'étape en cours »", () => {
  it("goes to the timetable's step at any time of every shipped service", () => {
    for (const s of services)
      s.steps.forEach((step, i) => {
        if (step.kind === "end" || step.end <= step.start) return;
        expect(followedStep(s.steps, step.end - 1, null), `${s.id} ${i}`).toBe(i);
        expect(stepBrief(step), `${s.id} ${i}`).toMatch(/\S/);
      });
  });

  it("stays on the course a late bus is still driving, and leaves it once it is over", () => {
    for (const c of courses) {
      const step = c.steps[c.index];
      if (step?.kind !== "course") throw new Error(c.name);
      const now = step.end + 240;
      expect(followedStep(c.steps, now, { step: c.index, offM: 5 }), c.name).toBe(c.index);
      expect(followedStep(c.steps, now, null), c.name).toBeGreaterThan(c.index);
    }
  });

  it("names the step in the driver's words", () => {
    const steps = services.find((s) => s.id === "203-NV0")?.steps ?? [];
    const i = steps.findIndex((s) => s.kind === "course" && s.leg.course === "65-40");
    expect(stepBrief(steps[i])).toMatch(/^Ligne 65 vers .+, départ 13:43$/);
    expect(stepBrief(steps[i - 1])).toBe("Pause, départ 13:43");
  });
});
