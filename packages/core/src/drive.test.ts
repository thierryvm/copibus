import { describe, expect, it } from "vitest";

import { APPROACH_MAX_M, APPROACH_MIN_M, approachDistance, distanceToStop, driveSteps, formatDistance, spokenDistance, splitLine, isApproaching, lineLength, nextStopIndex, projectOnLine, stepAt, stopsAlong } from "./drive.ts";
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

  it("returns null for an empty line", () => {
    expect(projectOnLine([], [50, 5])).toBeNull();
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
