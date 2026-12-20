import { describe, expect, it } from "vitest";

import { lineLength } from "./drive.ts";
import type { LatLon } from "./geo.ts";
import { decodePolyline } from "./network.ts";
import { blendRoad, encodePolyline, roadFromFile, roadSteps, simplifyRoad, splitRoad } from "./road.ts";
import { splitRoute } from "./routeStretch.ts";

// A coarse TEC shape: 2 points, 444 m north.
const coarse: LatLon[] = [
  [50.5, 5.7],
  [50.504, 5.7],
];
// The matched street: same course, 5 m east, densely drawn.
const street: LatLon[] = Array.from({ length: 21 }, (_, i): LatLon => [50.5 + i * 0.0002, 5.70007]);

describe("blendRoad", () => {
  it("draws the matched street, with distances along the TEC shape", () => {
    const road = blendRoad(coarse, street);
    expect(road.pts.length).toBe(street.length);
    expect(road.along[0]).toBeCloseTo(0, 0);
    expect(road.along[road.along.length - 1]).toBeCloseTo(lineLength(coarse), 0);
    for (let i = 1; i < road.along.length; i++) expect(road.along[i]).toBeGreaterThanOrEqual(road.along[i - 1] ?? 0);
  });

  it("falls back on the TEC shape where the match strays", () => {
    // A detour 300 m east in the middle of the street.
    const detour = street.map((p, i): LatLon => (i >= 8 && i <= 12 ? [p[0], 5.7045] : p));
    const road = blendRoad(coarse, detour);
    expect(road.pts.every(([, lon]) => lon < 5.701)).toBe(true);
  });

  it("covers the whole course when the match starts late and ends early", () => {
    const road = blendRoad(coarse, street.slice(5, 15));
    expect(road.pts[0]).toEqual(coarse[0]);
    expect(road.pts[road.pts.length - 1]).toEqual(coarse[1]);
  });

  it("keeps the TEC shape when nothing matches", () => {
    const road = blendRoad(coarse, [[50.6, 5.9]]);
    expect(road.pts).toEqual(coarse);
  });
});

describe("splitRoad", () => {
  const road = blendRoad(coarse, street);

  it("cuts where the bus is, at the same distance as the TEC shape", () => {
    const parts = splitRoad(road, 200, null);
    const ref = splitRoute(coarse, 200, null);
    const lastDone = parts.done[parts.done.length - 1] as LatLon;
    const refDone = ref.done[ref.done.length - 1] as LatLon;
    expect(lastDone[0]).toBeCloseTo(refDone[0], 4);
    expect(parts.next[0]).toEqual(lastDone);
    expect(parts.later).toEqual([]);
  });

  it("splits the next stretch from what comes after", () => {
    const parts = splitRoad(road, 100, 300);
    expect(parts.done.length).toBeGreaterThan(1);
    expect(parts.next.length).toBeGreaterThan(1);
    expect(parts.later.length).toBeGreaterThan(1);
    expect(parts.later[0]).toEqual(parts.next[parts.next.length - 1]);
  });

  it("draws the whole road ahead before the course starts", () => {
    const parts = splitRoad(road, null, null);
    expect(parts.done).toEqual([]);
    expect(parts.next).toEqual(road.pts);
  });
});

describe("road file", () => {
  it("round-trips points and distances", () => {
    const road = blendRoad(coarse, street);
    const pts = decodePolyline(encodePolyline(road.pts, 6), 6);
    expect(pts.length).toBe(road.pts.length);
    pts.forEach((p, i) => {
      expect(p[0]).toBeCloseTo((road.pts[i] as LatLon)[0], 6);
      expect(p[1]).toBeCloseTo((road.pts[i] as LatLon)[1], 6);
    });
    const back = roadFromFile(pts, roadSteps(road.along));
    expect(back?.along.map(Math.round)).toEqual(road.along.map(Math.round));
  });

  it("refuses steps that do not match the points", () => {
    expect(roadFromFile(coarse, [0])).toBeNull();
    expect(roadFromFile(coarse, [0, -3])).toBeNull();
    expect(roadFromFile(coarse, [0, "x"])).toBeNull();
  });

  it("simplifies a straight street to its ends", () => {
    const road = simplifyRoad(blendRoad(coarse, street));
    expect(road.pts.length).toBe(2);
    expect(road.along[1]).toBeCloseTo(lineLength(coarse), 0);
  });
});
