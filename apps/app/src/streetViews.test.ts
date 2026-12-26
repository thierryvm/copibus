import { describe, expect, it } from "vitest";
import { decodePolyline, haversine, parseLinePackage, type LatLon, type Stop } from "@copibus/core";
import index from "../public/data/index.json";
import file from "../public/data/streetview.json";
import { parseStreetViews, stopLinks } from "./streetViews.ts";

const files = import.meta.glob("../public/data/lines/*.json", { eager: true, import: "default" });
const packages = index.lines.map((line) => parseLinePackage(files[`../public/data/${line.file}`]));
const stops = new Map(packages.flatMap((p) => p.stops.map((s): [string, Stop] => [s.id, s])));
const views = parseStreetViews(file);

/** Metres from a point to a line, on a flat patch around the point. */
function distanceToLine(p: LatLon, line: readonly LatLon[]): number {
  const k = Math.cos((p[0] * Math.PI) / 180);
  const xy = (q: LatLon) => [(q[1] - p[1]) * 111_195 * k, (q[0] - p[0]) * 111_195] as const;
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1] as LatLon);
    const [bx, by] = xy(line[i] as LatLon);
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)));
  }
  return best;
}

describe("shipped road views", () => {
  it("belong to stops a driver can open, and cover all of line 64", () => {
    expect([...views.keys()].filter((id) => !stops.has(id))).toEqual([]);
    const line64 = packages.find((p) => p.route.short_name === "64");
    expect(line64?.stops.filter((s) => !views.has(s.id)).map((s) => s.name)).toEqual([]);
  });

  it("stand near the stop, on a road the bus takes", () => {
    const lines = new Map<string, LatLon[][]>();
    for (const pkg of packages)
      for (const pattern of pkg.patterns) {
        const line = decodePolyline(pattern.shape);
        for (const id of pattern.stops) lines.set(id, [...(lines.get(id) ?? []), line]);
      }
    const off: string[] = [];
    for (const [id, view] of views) {
      const stop = stops.get(id);
      if (!stop || !view) continue;
      const at: LatLon = [view.lat, view.lon];
      const far = haversine(at, [stop.lat, stop.lon]);
      const side = Math.min(...(lines.get(id) ?? []).map((l) => distanceToLine(at, l)));
      if (far > 60 || side > 25) off.push(`${id} ${stop.name}: ${far.toFixed(0)} m, ${side.toFixed(0)} m off the route`);
    }
    expect(off).toEqual([]);
  });
});

describe("stopLinks", () => {
  const stop = { id: "s", lat: 50.5, lon: 5.7 } as Stop;
  const MAP = { kind: "map", href: "https://www.google.com/maps/search/?api=1&query=50.500000%2C5.700000" };

  it("opens the checked road view, facing the driving direction", () => {
    const known = parseStreetViews({ stops: { s: ["EzQXjMzNgYURnRmiWY6sjQ", 50.50001, 5.70002] } });
    const links = stopLinks(known, stop, 90);
    expect(links).toHaveLength(1);
    expect(links[0]?.href).toContain("viewpoint=50.500010%2C5.700020&pano=EzQXjMzNgYURnRmiWY6sjQ&heading=90");
  });

  it("adds the map for an unchecked stop, and keeps only the map without a road view", () => {
    expect(stopLinks(new Map(), stop, null).map((l) => l.kind)).toEqual(["street", "map"]);
    expect(stopLinks(parseStreetViews({ stops: { s: null } }), stop, 90)).toEqual([MAP]);
  });

  it("never accepts a visitor's photo", () => {
    expect(parseStreetViews({ stops: { s: ["CIHM0ogKEICAgICx4eau_QE", 50.5, 5.7] } }).size).toBe(0);
  });
});
