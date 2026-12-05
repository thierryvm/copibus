import { describe, expect, it } from "vitest";

import { bearing, haversine, headingAlong, pointAlong, streetViewUrl, tripGpx, type LatLon } from "./geo.ts";
import type { StopTime } from "./network.ts";

describe("haversine", () => {
  it("measures one degree of latitude", () => {
    expect(haversine([50, 5], [51, 5])).toBeCloseTo(111_195, -1);
  });

  it("is zero for the same point", () => {
    expect(haversine([50.5, 5.7], [50.5, 5.7])).toBe(0);
  });
});

describe("bearing", () => {
  it("gives the four cardinal directions", () => {
    expect(bearing([50, 5], [51, 5])).toBeCloseTo(0, 5);
    expect(bearing([50, 5], [50, 6])).toBeCloseTo(89.6, 1); // east, bent by the great circle
    expect(bearing([51, 5], [50, 5])).toBeCloseTo(180, 5);
    expect(bearing([50, 6], [50, 5])).toBeCloseTo(270.4, 1);
  });
});

// An L-shaped street: ~1.1 km north, then ~0.7 km east.
const L: LatLon[] = [
  [50.5, 5.7],
  [50.51, 5.7],
  [50.51, 5.71],
];

describe("pointAlong", () => {
  it("walks the line and clamps to its ends", () => {
    expect(pointAlong(L, -5)).toEqual(L[0]);
    const mid = pointAlong(L, 556);
    expect(mid?.[0]).toBeCloseTo(50.505, 3);
    expect(mid?.[1]).toBeCloseTo(5.7, 6);
    expect(pointAlong(L, 1e6)).toEqual(L[2]);
    expect(pointAlong([], 10)).toBeNull();
  });
});

describe("headingAlong", () => {
  it("faces north on the first leg and east on the second", () => {
    expect(headingAlong(L, 100)).toBeCloseTo(0, 0);
    expect(headingAlong(L, 1300)).toBeCloseTo(90, 0);
  });

  it("looks back from just before the end of the line", () => {
    expect(headingAlong(L, 1e6)).toBeCloseTo(90, 0);
  });

  it("cannot tell a direction on a single point", () => {
    expect(headingAlong([[50.5, 5.7]], 0)).toBeNull();
  });
});

describe("streetViewUrl", () => {
  it("opens Street View facing the driving direction", () => {
    expect(streetViewUrl(50.5, 5.7, 359.6)).toBe(
      "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=50.500000%2C5.700000&heading=0",
    );
  });

  it("leaves the heading out when unknown", () => {
    expect(streetViewUrl(50.5, 5.7, null)).not.toContain("heading");
  });
});

describe("tripGpx", () => {
  it("writes the track and escaped stop names", () => {
    const stop = (name: string, quai: string | null): StopTime => ({
      stop: { id: name, name, lat: 50.5, lon: 5.7, quai, parent: null, parent_name: null },
      arrival: 0,
      departure: 0,
      dist_m: 0,
    });
    const gpx = tripGpx("64 <Liège>", L, [stop("A & B", null), stop("Gare", "D")]);
    expect(gpx).toContain("<name>64 &lt;Liège&gt;</name>");
    expect(gpx).toContain("<name>A &amp; B</name>");
    expect(gpx).toContain("<name>Gare (quai D)</name>");
    expect(gpx.match(/<trkpt /g)).toHaveLength(3);
    expect(gpx.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });
});
