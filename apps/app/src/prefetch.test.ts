import { describe, expect, it } from "vitest";
import { styleAssets, tileTemplate, tileUrl } from "./prefetch.ts";

// Shaped like the OpenFreeMap "liberty" style, trimmed to what the prefetch reads.
const style = {
  sources: {
    openmaptiles: { type: "vector", url: "https://tiles.openfreemap.org/planet" },
    hillshade: { type: "raster-dem", url: "https://example.org/dem" },
  },
  sprite: "https://tiles.openfreemap.org/sprites/ofm_f384/ofm",
  glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
  layers: [
    { id: "bg", type: "background" },
    { id: "road", type: "symbol", layout: { "text-font": ["Noto Sans Regular"] } },
    { id: "place", type: "symbol", layout: { "text-font": ["Noto Sans Bold"] } },
    { id: "poi", type: "symbol", layout: { "text-font": ["Noto Sans Regular"] } },
    { id: "expr", type: "symbol", layout: { "text-font": ["step", ["zoom"], ["literal", ["A"]], 10, ["literal", ["B"]]] } },
  ],
};

describe("styleAssets", () => {
  it("lists vector TileJSONs only", () => {
    expect(styleAssets(style).tileJsons).toEqual(["https://tiles.openfreemap.org/planet"]);
  });

  it("lists both sprite resolutions", () => {
    expect(styleAssets(style).sprites).toEqual([
      "https://tiles.openfreemap.org/sprites/ofm_f384/ofm.json",
      "https://tiles.openfreemap.org/sprites/ofm_f384/ofm.png",
      "https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.json",
      "https://tiles.openfreemap.org/sprites/ofm_f384/ofm@2x.png",
    ]);
  });

  it("lists each plain font stack once and skips expressions", () => {
    expect(styleAssets(style).glyphs).toEqual([
      "https://tiles.openfreemap.org/fonts/Noto Sans Regular/0-255.pbf",
      "https://tiles.openfreemap.org/fonts/Noto Sans Bold/0-255.pbf",
    ]);
  });

  it("reads sprite arrays", () => {
    const assets = styleAssets({ sprite: [{ id: "a", url: "https://x/s" }] });
    expect(assets.sprites).toContain("https://x/s@2x.png");
  });

  it("survives a malformed document", () => {
    expect(styleAssets(null)).toEqual({ tileJsons: [], sprites: [], glyphs: [] });
    expect(styleAssets({ sources: 3, layers: "x", glyphs: 1 })).toEqual({ tileJsons: [], sprites: [], glyphs: [] });
  });
});

describe("tile URLs", () => {
  it("takes the first template of a TileJSON", () => {
    const tj = { tiles: ["https://tiles.openfreemap.org/planet/20251201/{z}/{x}/{y}.pbf"] };
    const template = tileTemplate(tj);
    expect(template).not.toBeNull();
    expect(tileUrl(template ?? "", { z: 14, x: 8445, y: 5511 })).toBe("https://tiles.openfreemap.org/planet/20251201/14/8445/5511.pbf");
  });

  it("returns null without tiles", () => {
    expect(tileTemplate({})).toBeNull();
    expect(tileTemplate({ tiles: [] })).toBeNull();
  });
});
