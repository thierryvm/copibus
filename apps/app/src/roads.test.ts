import { describe, expect, it } from "vitest";
import { decodePolyline, lineLength, parseLinePackage, projectOnLine, ROAD_MAX_OFF_M } from "@copibus/core";
import index from "../public/data/index.json";
import maneuvers from "../public/data/maneuvers.json";
import { parseRoads } from "./roads.ts";

/** Guards on the shipped roads: each covers its whole TEC shape and never strays from it. */
const roads = parseRoads(maneuvers);
const files = import.meta.glob("../public/data/lines/*.json", { eager: true, import: "default" });
const shapes = new Map<string, [number, number][]>();
for (const line of index.lines) {
  const raw = files[`../public/data/${line.file}`];
  if (!raw) continue;
  const pkg = parseLinePackage(raw);
  pkg.patterns.forEach((p, i) => shapes.set(`${line.route_id}:${i}`, decodePolyline(p.shape)));
}

describe("shipped roads", () => {
  it("has a road for every course pattern with turns", () => {
    const keys = Object.entries(maneuvers.lines).flatMap(([r, ps]) => Object.keys(ps).map((p) => `${r}:${p}`));
    expect(keys.length).toBeGreaterThan(40);
    for (const k of keys) expect(roads.has(k), k).toBe(true);
  });

  it("covers each TEC shape from end to end, close to it", () => {
    for (const [key, road] of roads) {
      const shape = shapes.get(key);
      expect(shape, key).toBeDefined();
      if (!shape) continue;
      const total = lineLength(shape);
      expect(road.along[0], key).toBeLessThanOrEqual(2);
      expect(Math.abs((road.along[road.along.length - 1] ?? 0) - total), key).toBeLessThan(2);
      for (const p of road.pts) expect(projectOnLine(shape, p)?.off ?? Infinity, key).toBeLessThanOrEqual(ROAD_MAX_OFF_M + 2);
    }
  });
});
