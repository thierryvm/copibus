import { describe, expect, it } from "vitest";
import { corridorTiles, planDayTiles, tileAt } from "./tiles.ts";

// Banneux and Chênée, two real points of the Liège network.
const BANNEUX: [number, number] = [50.5517, 5.7486];
const CHENEE: [number, number] = [50.6118, 5.6201];

describe("tileAt", () => {
  it("matches the slippy-map formula for a known tile", () => {
    // Liège centre at z14, computed with the OSM wiki's asinh(tan(lat)) variant of the formula.
    expect(tileAt([50.6326, 5.5797], 14)).toEqual({ z: 14, x: 8445, y: 5511 });
    expect(tileAt([0, 0], 1)).toEqual({ z: 1, x: 1, y: 1 });
  });

  it("keeps tiles inside the world at the edges", () => {
    expect(tileAt([89, 180], 2)).toEqual({ z: 2, x: 3, y: 0 });
    expect(tileAt([-89, -180], 2)).toEqual({ z: 2, x: 0, y: 3 });
  });
});

describe("corridorTiles", () => {
  it("covers every tile between the two ends of a long segment", () => {
    const tiles = corridorTiles([[BANNEUX, CHENEE]], [14], 0);
    const xs = tiles.map((t) => t.x);
    const a = tileAt(BANNEUX, 14);
    const b = tileAt(CHENEE, 14);
    // No gap along x: every column between both ends appears.
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) expect(xs).toContain(x);
  });

  it("adds a ring of neighbours with a buffer and never repeats a tile", () => {
    const one = corridorTiles([[BANNEUX]], [14], 1);
    expect(one).toHaveLength(9);
    const keys = corridorTiles([[BANNEUX, CHENEE], [CHENEE, BANNEUX]], [12, 13, 14], 1).map((t) => `${t.z}/${t.x}/${t.y}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("sorts tiles from the coarsest zoom", () => {
    const zs = corridorTiles([[BANNEUX, CHENEE]], [14, 11, 12], 0).map((t) => t.z);
    expect(zs).toEqual([...zs].sort((a, b) => a - b));
  });

  it("returns nothing for no line", () => {
    expect(corridorTiles([], [14], 1)).toEqual([]);
  });
});

describe("planDayTiles", () => {
  it("keeps the full plan when it fits", () => {
    const plan = planDayTiles([[BANNEUX, CHENEE]], 1500);
    expect(plan.full).toBe(true);
    expect(plan.tiles.some((t) => t.z === 14)).toBe(true);
  });

  it("narrows the plan and says so when the budget is tight", () => {
    const full = planDayTiles([[BANNEUX, CHENEE]], 1500).tiles.length;
    const plan = planDayTiles([[BANNEUX, CHENEE]], full - 1);
    expect(plan.full).toBe(false);
    expect(plan.tiles.length).toBeLessThan(full);
  });

  it("never exceeds the budget", () => {
    const plan = planDayTiles([[BANNEUX, CHENEE]], 5);
    expect(plan.full).toBe(false);
    expect(plan.tiles.length).toBeLessThanOrEqual(5);
    expect(plan.tiles[0]?.z).toBe(11);
  });
});
