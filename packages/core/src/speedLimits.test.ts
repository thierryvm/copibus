import { describe, expect, it } from "vitest";
import type { LatLon } from "./geo.ts";
import { busLimit, fixCovers, fixPath, lineAsRoad, parseSpeedRows, postedLimitAt, type SpeedFix } from "./speedLimits.ts";

/** Due north from Banneux, one point about every 111 m. */
const north = (n: number, lon = 5.73): LatLon[] => Array.from({ length: n }, (_, i): LatLon => [50.53 + i * 0.001, lon]);
const rows = parseSpeedRows([[0, 50, 0], [500, 90, 0], [1500, 0, 0], [2000, 120, 1]]) ?? [];

describe("speed limits", () => {
  it("reads the limit in force, and leaves an unknown one unknown", () => {
    expect(postedLimitAt(rows, [], 0).kmh).toBe(50);
    expect(postedLimitAt(rows, [], 499).kmh).toBe(50);
    expect(postedLimitAt(rows, [], 500).kmh).toBe(90);
    expect(postedLimitAt(rows, [], 1700).kmh).toBeNull();
    expect(postedLimitAt([], [], 100).kmh).toBeNull();
  });

  it("refuses rows that do not read", () => {
    expect(parseSpeedRows(null)).toBeNull();
    expect(parseSpeedRows([[0, 50, 0], [0, 70, 0]])).toBeNull();
    expect(parseSpeedRows([["0", 50]])).toBeNull();
    expect(parseSpeedRows([[0, 500, 0]])).toBeNull();
  });

  it("holds a bus to 75, or 90 on a motorway or four lanes", () => {
    expect(busLimit(50, false)).toBe(50);
    expect(busLimit(90, false)).toBe(75);
    expect(busLimit(90, true)).toBe(90);
    expect(busLimit(120, true)).toBe(90);
  });
});

describe("driver corrections of a limit", () => {
  const road = lineAsRoad(north(30));
  const make = (path: readonly LatLon[], kmh: number | null, at = 1): SpeedFix => ({ id: String(at), path, kmh, at });

  it("runs from just behind the bus to the next change of limit", () => {
    const covers = fixCovers(road, [make(fixPath(road, rows, [], 800), 70)]);
    expect(covers).toHaveLength(1);
    expect(postedLimitAt(rows, covers, 800).kmh).toBe(70);
    expect(postedLimitAt(rows, covers, 740).kmh).toBe(70);
    expect(postedLimitAt(rows, covers, 650).kmh).toBe(90);
    expect(postedLimitAt(rows, covers, 1450).kmh).toBe(70);
    expect(postedLimitAt(rows, covers, 1560).kmh).toBeNull();
  });

  it("hides a limit reported wrong until the right one is chosen", () => {
    const covers = fixCovers(road, [make(fixPath(road, rows, [], 800), null)]);
    const here = postedLimitAt(rows, covers, 900);
    expect(here.kmh).toBeNull();
    expect(here.fix).not.toBeNull();
  });

  it("holds on another course of the same road, not the other way, nor on a crossing one", () => {
    const fix = make(fixPath(road, rows, [], 800), 70);
    const later = lineAsRoad(north(20).slice(5));
    expect(fixCovers(later, [fix])).toHaveLength(1);
    expect(fixCovers(lineAsRoad([...north(30)].reverse()), [fix])).toEqual([]);
    const crossing = lineAsRoad([[50.54, 5.72], [50.54, 5.73], [50.54, 5.74]]);
    expect(fixCovers(crossing, [fix])).toEqual([]);
    expect(fixCovers(lineAsRoad(north(30, 5.731)), [fix])).toEqual([]);
  });

  it("lets the latest correction win", () => {
    const first = make(fixPath(road, rows, [], 700), 70, 1);
    const covers1 = fixCovers(road, [first]);
    const second = make(fixPath(road, rows, covers1, 1100), 50, 2);
    const covers = fixCovers(road, [second, first]);
    expect(postedLimitAt(rows, covers, 800).kmh).toBe(70);
    expect(postedLimitAt(rows, covers, 1200).kmh).toBe(50);
  });
});
