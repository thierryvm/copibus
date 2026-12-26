import { describe, expect, it } from "vitest";

import { bearing, haversine, headingAlong, pointAlong, streetViewUrl, stopLabel, gpxDocument, tripGpx, dayGpx, gpxTracksDocument, gpxFileName, type LatLon } from "./geo.ts";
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

  it("names the road view when its ID is known, so that no isolated photo opens instead", () => {
    expect(streetViewUrl(50.5, 5.7, 90, "EzQXjMzNgYURnRmiWY6sjQ")).toBe(
      "https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=50.500000%2C5.700000&pano=EzQXjMzNgYURnRmiWY6sjQ&heading=90",
    );
  });
});

const stopAt = (name: string, quai: string | null, seconds: number): StopTime => ({
  stop: { id: name, name, lat: 50.5, lon: 5.7, quai, parent: null, parent_name: null },
  arrival: seconds,
  departure: seconds,
  dist_m: 0,
});

describe("stopLabel", () => {
  it("adds the platform once", () => {
    expect(stopLabel(stopAt("Gare", "D", 0).stop)).toBe("Gare · quai D");
    expect(stopLabel(stopAt("Gare - Quai D", "D", 0).stop)).toBe("Gare, quai D");
    expect(stopLabel(stopAt("Place", null, 0).stop)).toBe("Place");
  });
});

describe("tripGpx", () => {
  it("names the departure, the stops and the terminus with their times", () => {
    const gpx = tripGpx("12:45 64-18 <Sprimont> → Gare", L, [
      stopAt("A & B", null, 12 * 3600 + 45 * 60),
      stopAt("Mid", null, 12 * 3600 + 50 * 60),
      stopAt("Gare - Quai D", "D", 13 * 3600 + 5 * 60),
    ]);
    expect(gpx).toContain("<metadata><name>12:45 64-18 &lt;Sprimont&gt; → Gare</name></metadata>");
    expect(gpx).toContain("<name>Départ 12:45 · A &amp; B</name><desc>");
    expect(gpx).toContain("<name>12:50 · Mid</name>");
    expect(gpx).toContain("<name>Terminus 13:05 · Gare, quai D</name>");
    expect(gpx.match(/quai D/g)).toHaveLength(1);
    expect(gpx.match(/<wpt /g)).toHaveLength(3);
    expect(gpx.match(/<trkpt /g)).toHaveLength(3);
    expect(gpx.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });
});

describe("dayGpx", () => {
  it("puts every course of the day in one file, one track each", () => {
    const gpx = dayGpx("Service 203 · mardi 8 décembre", [
      { course: "64-18", title: "12:45 64-18", line: L, stops: [stopAt("A", null, 12 * 3600 + 45 * 60), stopAt("B", null, 13 * 3600)] },
      { course: "65-3", title: "13:20 65-3", line: L, stops: [stopAt("B", null, 13 * 3600 + 20 * 60), stopAt("C", null, 13 * 3600 + 40 * 60)] },
    ]);
    expect(gpx.match(/<trk>/g)).toHaveLength(2);
    expect(gpx).toContain("<trk><name>12:45 64-18</name>");
    expect(gpx).toContain("<trk><name>13:20 65-3</name>");
    expect(gpx).toContain("<name>Départ 64-18 12:45 · A</name>");
    expect(gpx).toContain("<name>Terminus 65-3 13:40 · C</name>");
    expect(gpx.match(/<wpt /g)).toHaveLength(4);
  });

  it("keeps the stops of a course whose shape is unknown, without a track", () => {
    const gpx = dayGpx("Service 203", [
      { course: "64-18", title: "12:45 64-18", line: L, stops: [stopAt("A", null, 45_900), stopAt("B", null, 46_800)] },
      { course: "65-3", title: "13:20 65-3", line: [], stops: [stopAt("B", null, 48_000), stopAt("C", null, 49_200)] },
    ]);
    expect(gpx.match(/<trk>/g)).toHaveLength(1);
    expect(gpx).not.toContain("<trk><name>13:20 65-3</name>");
    expect(gpx).toContain("<name>Terminus 65-3 13:40 · C</name>");
  });

  it("writes an empty but valid file for a day with no course found", () => {
    const gpx = dayGpx("Vide", []);
    expect(gpx).not.toContain("<trk>");
    expect(gpx).toContain("</gpx>");
  });
});

describe("gpxTracksDocument", () => {
  it("drops a track with fewer than two points", () => {
    const gpx = gpxTracksDocument("x", [], [{ name: "one", line: L.slice(0, 1) }, { name: "two", line: L }]);
    expect(gpx.match(/<trk>/g)).toHaveLength(1);
    expect(gpx).toContain("<name>two</name>");
  });
});

describe("gpxDocument", () => {
  it("writes only waypoints when no route is known", () => {
    const gpx = gpxDocument("HLP", [{ lat: 50.5, lon: 5.7, name: "Arrivée" }], null);
    expect(gpx).toContain("<name>Arrivée</name>");
    expect(gpx).not.toContain("<trk>");
  });
});

describe("gpxFileName", () => {
  it("keeps the time, the course and the ends readable", () => {
    expect(gpxFileName("12:45 64-18 Liège-Guillemins → Sprimont")).toBe("copibus_12h45_64-18_Liege-Guillemins_-_Sprimont.gpx");
    expect(gpxFileName("→")).toBe("copibus_-.gpx");
    expect(gpxFileName("")).toBe("copibus_trajet.gpx");
  });
});
