import { describe, expect, it } from "vitest";

import { activeStep, HOLD_MAX_S, APPROACH_MAX_M, BANNEUX_DEPOT, SPRIMONT_DEPOT, depotLabel, depotOfPlace, depotVisits, nearRoute, APPROACH_MIN_M, approachDistance, distanceToStop, driveSteps, formatDistance, spokenDistance, splitLine, isApproaching, lineLength, nextStopIndex, projectOnLine, reachAhead, forwardNextStop, MAX_BUS_SPEED_MS, stepAt, stopsAlong } from "./drive.ts";
import type { DayLeg, LatLon } from "./geo.ts";
import type { StopTime } from "./network.ts";

const stop = (id: string, lat: number, lon: number, departure: number): StopTime => ({
  stop: { id, name: id, lat, lon, quai: null, parent: null, parent_name: null },
  arrival: departure,
  departure,
  dist_m: 0,
});

// A straight street going north from Banneux-ish coordinates, ~111 m per 0.001°.
const north: LatLon[] = [
  [50.53, 5.79],
  [50.535, 5.79],
  [50.54, 5.79],
];
const legA: DayLeg = {
  course: "1",
  title: "A",
  line: north,
  stops: [stop("a1", 50.53, 5.79, 6 * 3600), stop("a2", 50.535, 5.79, 6 * 3600 + 300), stop("a3", 50.54, 5.79, 6 * 3600 + 600)],
};
// Starts at the terminus of A: a pause, not an empty run.
const legB: DayLeg = {
  course: "2",
  title: "B",
  line: [...north].reverse(),
  stops: [stop("b1", 50.5401, 5.7901, 7 * 3600), stop("b2", 50.53, 5.79, 7 * 3600 + 600)],
};
// Starts 5 km away: an empty run.
const legC: DayLeg = {
  course: "3",
  title: "C",
  line: [
    [50.58, 5.79],
    [50.59, 5.79],
  ],
  stops: [stop("c1", 50.58, 5.79, 8 * 3600), stop("c2", 50.59, 5.79, 8 * 3600 + 900)],
};

describe("driveSteps", () => {
  it("alternates courses and transfers and ends the service", () => {
    const steps = driveSteps([legA, legB, legC]);
    expect(steps.map((s) => s.kind)).toEqual(["course", "transfer", "course", "transfer", "course", "end"]);
  });

  it("tells a pause at the same terminus from an empty run elsewhere", () => {
    const steps = driveSteps([legA, legB, legC]);
    const transfers = steps.filter((s) => s.kind === "transfer");
    expect(transfers.map((t) => t.empty)).toEqual([false, true]);
  });

  it("times each step from the timetable", () => {
    const [course, transfer] = driveSteps([legA, legB]);
    expect(course).toMatchObject({ start: 6 * 3600, end: 6 * 3600 + 600 });
    expect(transfer).toMatchObject({ start: 6 * 3600 + 600, end: 7 * 3600 });
  });

  it("skips legs without stops and still ends", () => {
    const empty: DayLeg = { course: "x", title: "x", line: [], stops: [] };
    expect(driveSteps([empty]).map((s) => s.kind)).toEqual(["end"]);
  });
});

describe("driveSteps with the depot", () => {
  const visits = [
    { phase: "prise" as const, start: 5 * 3600 + 48 * 60, leave: 5 * 3600 + 58 * 60 },
    { phase: "coupure" as const, start: 6 * 3600 + 40 * 60, leave: 7 * 3600 + 40 * 60 },
    { phase: "fin" as const, start: 9 * 3600, leave: 9 * 3600 },
  ];
  // legA 06:00-06:10, legC 08:00-08:15: prise, out, A, in, coupure, out, C, in, fin.
  const steps = driveSteps([legA, legC], { stop: BANNEUX_DEPOT, visits });

  it("takes the bus out of the depot, back for the break, out again and home", () => {
    expect(steps.map((s) => (s.kind === "transfer" ? `transfer:${s.role}` : s.kind === "depot" ? `depot:${s.phase}` : s.kind))).toEqual([
      "depot:prise",
      "transfer:out",
      "course",
      "transfer:in",
      "depot:coupure",
      "transfer:out",
      "course",
      "transfer:in",
      "end",
    ]);
  });

  it("times the depot runs from the duty and the timetable", () => {
    expect(steps[0]).toMatchObject({ start: 5 * 3600 + 48 * 60, end: 5 * 3600 + 58 * 60 });
    expect(steps[1]).toMatchObject({ start: 5 * 3600 + 58 * 60, end: 6 * 3600, empty: true });
    expect(steps[3]).toMatchObject({ start: 6 * 3600 + 600, end: 6 * 3600 + 40 * 60, empty: true });
    expect(steps[5]).toMatchObject({ start: 7 * 3600 + 40 * 60, end: 8 * 3600 });
  });

  it("ends the day at the depot, not at the last stop", () => {
    const end = steps[steps.length - 1];
    expect(end).toMatchObject({ kind: "end", start: 9 * 3600 });
    expect(end?.kind === "end" && end.at?.stop.id).toBe(BANNEUX_DEPOT.id);
  });

  it("runs from and to the depot's own place", () => {
    const out = steps[1];
    const back = steps[3];
    expect(out?.kind === "transfer" && out.from.stop.id).toBe(BANNEUX_DEPOT.id);
    expect(out?.kind === "transfer" && out.to.stop.id).toBe("a1");
    expect(back?.kind === "transfer" && back.from.stop.id).toBe("a3");
    expect(back?.kind === "transfer" && back.to.stop.id).toBe(BANNEUX_DEPOT.id);
  });

  it("points the clock at the depot before the service when preparing the day", () => {
    expect(stepAt(steps, -3600)).toBe(0);
  });

  it("starts and ends at the depot each visit names, whatever the default", () => {
    const named = visits.map((v, i) => ({ ...v, stop: i === 1 ? BANNEUX_DEPOT : SPRIMONT_DEPOT }));
    const own = driveSteps([legA, legC], { stop: BANNEUX_DEPOT, visits: named });
    const first = own[0];
    const last = own[own.length - 1];
    expect(first?.kind === "depot" && first.at.stop.id).toBe(SPRIMONT_DEPOT.id);
    expect(last?.kind === "end" && last.at?.stop.id).toBe(SPRIMONT_DEPOT.id);
    expect(own.find((s) => s.kind === "depot" && s.phase === "coupure")).toMatchObject({ at: { stop: { id: BANNEUX_DEPOT.id } } });
  });

  it("keeps the old shape without visits", () => {
    expect(driveSteps([legA, legC], { stop: BANNEUX_DEPOT, visits: [] }).map((s) => s.kind)).toEqual(["course", "transfer", "course", "end"]);
  });
});

describe("depotVisits", () => {
  const e = (start: string, kind: "COM" | "HLP" | "break" | "end" | "other", place: string) => ({ start, kind, place, vehicle: null });

  it("reads taking up service, the break and the end at the depot from the sheet", () => {
    const entries = [
      e("05:48", "other", "Banneux Dépôt"),
      e("05:58", "HLP", "Banneux Dépôt"),
      e("06:23", "COM", "Sprimont Fond Leval"),
      e("08:17", "HLP", "Theux St-Roch"),
      e("08:28", "break", "Banneux Dépôt"),
      e("12:45", "HLP", "Banneux Dépôt"),
      e("13:10", "COM", "Aywaille Gare SNCB"),
      e("17:57", "end", "Banneux Dépôt"),
    ];
    const h = (hh: number, mm: number) => hh * 3600 + mm * 60;
    expect(depotVisits(entries)).toEqual([
      { phase: "prise", start: h(5, 48), leave: h(5, 58), stop: BANNEUX_DEPOT },
      { phase: "coupure", start: h(8, 28), leave: h(12, 45), stop: BANNEUX_DEPOT },
      { phase: "fin", start: h(17, 57), leave: h(17, 57), stop: BANNEUX_DEPOT },
    ]);
  });

  it("takes the depot each line names: out of Sprimont, a break at Banneux, home to Sprimont", () => {
    const entries = [
      e("08:07", "other", "Sprimont Dépôt"),
      e("08:17", "HLP", "Sprimont Dépôt"),
      e("08:39", "COM", "Banneux Eglise"),
      e("15:33", "break", "Banneux Dépôt"),
      e("17:57", "HLP", "Banneux Dépôt"),
      e("20:45", "end", "Sprimont Dépôt"),
    ];
    expect(depotVisits(entries).map((v) => [v.phase, v.stop?.id])).toEqual([
      ["prise", SPRIMONT_DEPOT.id],
      ["coupure", BANNEUX_DEPOT.id],
      ["fin", SPRIMONT_DEPOT.id],
    ]);
  });

  it("keeps breaks and ends elsewhere out of the depot", () => {
    expect(depotVisits([e("06:00", "COM", "Liège"), e("09:00", "break", "Liège Guillemins"), e("12:00", "end", "Aywaille")])).toEqual([]);
  });
});

describe("nearRoute", () => {
  it("follows the bus on or beside the route", () => {
    expect(nearRoute(north, legA.stops, [50.535, 5.791])).toBe(true);
  });

  it("ignores a phone far away, at home preparing the day", () => {
    expect(nearRoute(north, legA.stops, [50.47, 5.72])).toBe(false);
  });

  it("uses the stops when the step has no line", () => {
    expect(nearRoute([], legA.stops, [50.5301, 5.7901])).toBe(true);
    expect(nearRoute([], [], [50.53, 5.79])).toBe(false);
  });
});

describe("stepAt", () => {
  const steps = driveSteps([legA, legB, legC]);

  it("shows the first course before the service starts", () => {
    expect(stepAt(steps, 5 * 3600)).toBe(0);
  });

  it("follows the clock through courses and transfers", () => {
    expect(stepAt(steps, 6 * 3600 + 100)).toBe(0);
    expect(stepAt(steps, 6 * 3600 + 900)).toBe(1);
    expect(stepAt(steps, 7 * 3600 + 60)).toBe(2);
  });

  it("lands on the end once the last course is over", () => {
    expect(stepAt(steps, 23 * 3600)).toBe(steps.length - 1);
  });
});

describe("activeStep", () => {
  const steps = driveSteps([legA, legB, legC]);
  const first = steps[0];
  const end0 = first?.kind === "course" ? first.end : 0;
  const late = end0 + 120;
  const clock = stepAt(steps, late);

  it("keeps a late course while the bus is on its line short of the end", () => {
    expect(clock).toBeGreaterThan(0);
    expect(activeStep(steps, late, clock, { step: 0, remainingM: 800, offM: 20 })).toBe(0);
  });

  it("lets the clock win once the course is arrived, off its line, or far too late", () => {
    expect(activeStep(steps, late, clock, { step: 0, remainingM: 10, offM: 20 })).toBe(clock);
    expect(activeStep(steps, late, clock, { step: 0, remainingM: 800, offM: 400 })).toBe(clock);
    expect(activeStep(steps, end0 + HOLD_MAX_S + 1, stepAt(steps, end0 + HOLD_MAX_S + 1), { step: 0, remainingM: 800, offM: 20 })).toBe(
      stepAt(steps, end0 + HOLD_MAX_S + 1),
    );
    expect(activeStep(steps, late, clock, null)).toBe(clock);
  });

  it("never holds a transfer or a step ahead of the clock", () => {
    expect(activeStep(steps, 7 * 3600 + 60, 2, { step: 1, remainingM: 800, offM: 20 })).toBe(2);
    expect(activeStep(steps, late, clock, { step: clock, remainingM: 800, offM: 20 })).toBe(clock);
  });
});

describe("projectOnLine", () => {
  it("measures how far along and how far off the line a point is", () => {
    const p = projectOnLine(north, [50.535, 5.7905]);
    expect(p?.along).toBeCloseTo(556, -1);
    expect(p?.off).toBeCloseTo(35, -1);
  });

  it("clamps to the ends", () => {
    expect(projectOnLine(north, [50.52, 5.79])?.along).toBe(0);
    expect(projectOnLine(north, [50.55, 5.79])?.along).toBeCloseTo(lineLength(north), 3);
  });

  it("keeps to the current pass on an out-and-back line", () => {
    const outAndBack: LatLon[] = [...north, ...[...north].reverse().slice(1)];
    const point: LatLon = [50.535, 5.79];
    // Without a hint the first pass wins; with a hint late in the trip, the return pass.
    expect(projectOnLine(outAndBack, point)?.along).toBeCloseTo(556, -1);
    expect(projectOnLine(outAndBack, point, 1100)?.along).toBeCloseTo(1668, -1);
  });

  it("does not skip a school spur when the way back lies a little closer", () => {
    // Line 389: up a side road to a school or a quarry and back the same way.
    // The way back is drawn 3 m aside; a fix on it, while the bus is still going up.
    const up: LatLon[] = [[50.52, 5.79], [50.525, 5.79], [50.53, 5.79]];
    const back: LatLon[] = [[50.53, 5.79004], [50.525, 5.79004], [50.52, 5.79004]];
    const spur = [...up, ...back];
    const fix: LatLon = [50.524, 5.79004];
    const p = projectOnLine(spur, fix, 400);
    expect(p?.along).toBeCloseTo(445, -1);
    // Without a hint, the closest pass still wins.
    expect(projectOnLine(spur, fix)?.along).toBeGreaterThan(1100);
  });

  it("returns null for an empty line", () => {
    expect(projectOnLine([], [50, 5])).toBeNull();
  });

  // The way back drawn 5 m east of the way out, as two carriageways often are.
  const back: LatLon[] = [...north].reverse().map(([la, lo]) => [la, lo + 0.00007] as LatLon);
  const outAndBack: LatLon[] = [...north, ...back];
  // A fix on the way out, pushed 4 m east by GPS noise: nearer the way back.
  const noisy: LatLon = [50.535, 5.79006];

  it("takes the pass that runs the way the bus is heading", () => {
    // Heading north (way out): the way out, even though the way back is nearer.
    expect(projectOnLine(outAndBack, noisy, undefined, { heading: 0 })?.along).toBeCloseTo(556, -1);
    // Heading south: the way back.
    expect(projectOnLine(outAndBack, noisy, undefined, { heading: 180 })?.along).toBeGreaterThan(1500);
  });

  it("never jumps further ahead than the bus can have driven since the last fix", () => {
    // Even without a time bound, the nearest pass ahead now wins over the way back (the Banneux bug).
    expect(projectOnLine(outAndBack, noisy, 500)?.along).toBeCloseTo(556, -1);
    // One second later the bus is at most ~100 m further: it stays on the way out.
    expect(projectOnLine(outAndBack, noisy, 500, { maxAheadM: reachAhead(1, 10) })?.along).toBeCloseTo(556, -1);
  });
});

describe("reachAhead", () => {
  it("grows with the time since the last fix, within bounds", () => {
    expect(reachAhead(0)).toBe(60);
    expect(reachAhead(1, 10)).toBe(60 + 10 + MAX_BUS_SPEED_MS);
    expect(reachAhead(10)).toBe(60 + 10 * MAX_BUS_SPEED_MS);
    expect(reachAhead(600)).toBe(2000);
    expect(reachAhead(Number.NaN)).toBe(60);
  });
});

describe("forwardNextStop", () => {
  it("never goes back to a stop the bus was seen past", () => {
    expect(forwardNextStop(null, 3)).toBe(3);
    expect(forwardNextStop(4, 3)).toBe(4);
    expect(forwardNextStop(4, 6)).toBe(6);
    expect(forwardNextStop(4, null)).toBeNull();
  });
});

describe("nextStopIndex", () => {
  const alongs = stopsAlong(legA.line, legA.stops);

  it("places stops in order along the line", () => {
    expect(alongs[0]).toBe(0);
    expect(alongs[1]).toBeCloseTo(556, -1);
    expect(alongs[2]).toBeCloseTo(1112, -1);
  });

  it("names the first stop not yet passed from the position", () => {
    expect(nextStopIndex(legA.stops, alongs, 100, 0)).toBe(1);
    expect(nextStopIndex(legA.stops, alongs, alongs[1] ?? 0, 0)).toBe(1); // at the stop: not passed yet
    expect(nextStopIndex(legA.stops, alongs, (alongs[1] ?? 0) + 20, 0)).toBe(2);
    expect(nextStopIndex(legA.stops, alongs, 2000, 0)).toBeNull();
  });

  it("falls back to the clock without a position", () => {
    expect(nextStopIndex(legA.stops, alongs, null, 6 * 3600 + 200)).toBe(1);
    expect(nextStopIndex(legA.stops, alongs, null, 9 * 3600)).toBeNull();
  });
});

describe("stop announcements on approach", () => {
  const alongs = stopsAlong(legA.line, legA.stops);
  const at2 = alongs[1] ?? 0;

  it("scales the approach distance with the segment's speed, within bounds", () => {
    // legA: ~556 m in 300 s (~1.9 m/s) -> floor.
    expect(approachDistance(legA.stops, alongs, 1)).toBe(APPROACH_MIN_M);
    // Same distance in 20 s (~28 m/s, a fast road) -> ceiling.
    const fast = [stop("a1", 50.53, 5.79, 6 * 3600), stop("a2", 50.535, 5.79, 6 * 3600 + 20)];
    expect(approachDistance(fast, alongs, 1)).toBe(APPROACH_MAX_M);
  });

  it("stays silent far from the stop and speaks once close", () => {
    expect(isApproaching(legA.stops, alongs, 1, at2 - 400, 0)).toBe(false);
    expect(isApproaching(legA.stops, alongs, 1, at2 - 150, 0)).toBe(true);
    expect(isApproaching(legA.stops, alongs, 1, at2, 0)).toBe(true);
    expect(isApproaching(legA.stops, alongs, 1, at2 + 50, 0)).toBe(false); // already passed
  });

  it("uses the clock without a position", () => {
    const arrival = 6 * 3600 + 300;
    expect(isApproaching(legA.stops, alongs, 1, null, arrival - 120)).toBe(false);
    expect(isApproaching(legA.stops, alongs, 1, null, arrival - 20)).toBe(true);
    expect(isApproaching(legA.stops, alongs, 1, null, arrival + 60)).toBe(false); // time already gone by
  });

  it("never announces the first stop", () => {
    expect(isApproaching(legA.stops, alongs, 0, 0, 6 * 3600)).toBe(false);
  });
});

describe("distance to the next stop", () => {
  const alongs = stopsAlong(legA.line, legA.stops);
  const at2 = alongs[1] ?? 0;

  it("is measured along the line from the bus position", () => {
    expect(distanceToStop(alongs, 1, at2 - 300)).toBeCloseTo(300, 6);
    expect(distanceToStop(alongs, 1, at2 + 10)).toBe(0); // just passed: never negative
    expect(distanceToStop(alongs, 1, null)).toBeNull();
    expect(distanceToStop(alongs, 9, 0)).toBeNull();
  });

  it("is written and spoken the way a driver reads it", () => {
    expect(formatDistance(43)).toBe("40 m");
    expect(formatDistance(372)).toBe("350 m");
    expect(formatDistance(1000)).toBe("1 km");
    expect(formatDistance(1234)).toBe("1,2 km");
    expect(spokenDistance(372)).toBe("350 mètres");
    expect(spokenDistance(1234)).toBe("1 kilomètre 200");
    expect(spokenDistance(2010)).toBe("2 kilomètres");
  });
});

describe("splitLine", () => {
  const line: LatLon[] = [
    [50.5, 5.7],
    [50.501, 5.7],
    [50.502, 5.7],
  ];
  const len = lineLength(line);

  it("keeps the whole line ahead before the bus has a position", () => {
    expect(splitLine(line, null)).toEqual({ done: [], ahead: line });
    expect(splitLine(line, 0)).toEqual({ done: [], ahead: line });
  });

  it("cuts mid-segment and shares the cut point", () => {
    const { done, ahead } = splitLine(line, len / 4);
    expect(done).toHaveLength(2);
    expect(ahead).toHaveLength(3);
    expect(done[1]).toEqual(ahead[0]);
    expect(lineLength(done)).toBeCloseTo(len / 4, 0);
    expect(lineLength(ahead)).toBeCloseTo((3 * len) / 4, 0);
  });

  it("puts everything behind past the end", () => {
    expect(splitLine(line, len + 50)).toEqual({ done: line, ahead: [] });
  });
});

describe("depots", () => {
  it("reads the depot a sheet line names", () => {
    expect(depotOfPlace("Sprimont Dépôt").id).toBe(SPRIMONT_DEPOT.id);
    expect(depotOfPlace("Florzé Dépôt").id).toBe(SPRIMONT_DEPOT.id);
    expect(depotOfPlace("Banneux Dépôt").id).toBe(BANNEUX_DEPOT.id);
  });

  it("gives a bare depot line the version's depot", () => {
    expect(depotOfPlace("Dépôt", SPRIMONT_DEPOT).id).toBe(SPRIMONT_DEPOT.id);
    expect(depotOfPlace("Banneux Dépôt", SPRIMONT_DEPOT).id).toBe(BANNEUX_DEPOT.id);
    expect(depotVisits([{ start: "08:00", kind: "other", place: "Dépôt", vehicle: null }], SPRIMONT_DEPOT)[0]?.stop?.id).toBe(SPRIMONT_DEPOT.id);
  });

  it("names the depot as a driver says it", () => {
    expect(depotLabel(SPRIMONT_DEPOT)).toBe("Dépôt de Sprimont");
    expect(depotLabel(BANNEUX_DEPOT)).toBe("Dépôt de Banneux");
  });
});
