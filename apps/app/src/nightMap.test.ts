import { describe, expect, it } from "vitest";
import type { LayerSpecification } from "maplibre-gl";
import { NIGHT, nightChanges, routeScale } from "./nightMap.ts";

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string): number => {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const road = (id: string): LayerSpecification => ({ id, type: "line", source: "openmaptiles", "source-layer": "transportation" });

describe("night map", () => {
  it("draws roads and names that stand out from the ground", () => {
    expect(contrast(NIGHT.minor, NIGHT.ground)).toBeGreaterThan(3.5);
    expect(contrast(NIGHT.main, NIGHT.ground)).toBeGreaterThan(7);
    expect(contrast(NIGHT.text, NIGHT.ground)).toBeGreaterThan(12);
  });

  it("recolours roads by kind, whatever the layer is called", () => {
    const color = (id: string) => nightChanges(road(id)).find(([, name]) => name === "line-color")?.[2];
    expect(JSON.stringify(color("highway_minor"))).toContain(NIGHT.main);
    expect(color("highway_major_casing")).toBe(NIGHT.casing);
  });

  it("makes street names light and bigger, and leaves icons alone", () => {
    const names: LayerSpecification = { id: "names", type: "symbol", source: "openmaptiles", "source-layer": "transportation_name", layout: { "text-field": "{name}" } };
    const changed = nightChanges(names).map(([, name]) => name);
    expect(changed).toContain("text-color");
    expect(changed).toContain("text-size");
    expect(nightChanges({ id: "oneway", type: "symbol", source: "openmaptiles", "source-layer": "transportation", layout: { "icon-image": "oneway" } })).toEqual([]);
  });

  it("enlarges the route on a big screen only", () => {
    expect(routeScale(390)).toBe(1);
    expect(routeScale(1600)).toBeGreaterThan(1.4);
  });
});
