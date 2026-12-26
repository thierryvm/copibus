import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DAY_DATA_FILES, isComplete, linePackageUrls, missingFromCache, pickProbes, styleAssets, tileTemplate, tileUrl } from "./prefetch.ts";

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

describe("isComplete", () => {
  it("needs no failure, some templates, some tiles and a full run", () => {
    expect(isComplete(0, 1, 10, true)).toBe(true);
    expect(isComplete(1, 1, 10, true)).toBe(false);
    expect(isComplete(0, 0, 10, true)).toBe(false);
    expect(isComplete(0, 1, 0, true)).toBe(false);
    expect(isComplete(0, 1, 10, false)).toBe(false);
  });
});

describe("pickProbes", () => {
  const tiles = Array.from({ length: 100 }, (_, i) => `t${i}`);
  it("takes style files first, then tiles spread along the list", () => {
    const picked = pickProbes(["a", "b"], tiles, 6);
    expect(picked.slice(0, 2)).toEqual(["a", "b"]);
    expect(picked.slice(2)).toEqual(["t0", "t25", "t50", "t75"]);
  });
  it("never exceeds the count nor repeats a tile", () => {
    const picked = pickProbes(["a", "b", "c", "d", "e"], ["t0", "t1"], 6);
    expect(picked).toEqual(["a", "b", "c", "t0", "t1"]);
  });
  it("returns only the style files when there are no tiles", () => {
    expect(pickProbes(["a"], [], 6)).toEqual(["a"]);
  });
});

describe("missingFromCache", () => {
  it("lists the urls the cache does not hold", async () => {
    const held = new Set(["x", "z"]);
    const missing = await missingFromCache(["x", "y", "z", "w"], (u) => Promise.resolve(held.has(u) ? {} : undefined));
    expect(missing).toEqual(["y", "w"]);
  });
});

describe("DAY_DATA_FILES", () => {
  it("lists every data file at the top of public/data, and only those", () => {
    // The service worker no longer precaches data: a file left out here would be missing offline.
    const dir = fileURLToPath(new URL("../public/data/", import.meta.url));
    const onDisk = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => `/data/${e.name}`)
      .sort();
    expect([...DAY_DATA_FILES].sort()).toEqual(onDisk);
  });
});

describe("linePackageUrls", () => {
  it("lists every line package of the shipped index but the neighbours, loaded when asked", () => {
    const dir = fileURLToPath(new URL("../public/data/", import.meta.url));
    const index = JSON.parse(readFileSync(`${dir}index.json`, "utf8")) as { neighbours: { file: string }[] };
    const asked = new Set(index.neighbours.map((l) => `/data/${l.file}`));
    const onDisk = readdirSync(`${dir}lines`)
      .filter((n) => n.endsWith(".json"))
      .map((n) => `/data/lines/${n}`)
      .filter((f) => !asked.has(f))
      .sort();
    expect(linePackageUrls(index).sort()).toEqual(onDisk);
  });

  it("ignores malformed entries and paths that leave the lines folder", () => {
    const index = {
      lines: [
        { file: "lines/a.json" },
        { file: "../secret.json" },
        { file: "https://evil.example/x.json" },
        { file: "lines/../index.json" },
        { file: 42 },
        null,
      ],
    };
    expect(linePackageUrls(index)).toEqual(["/data/lines/a.json"]);
    expect(linePackageUrls(null)).toEqual([]);
    expect(linePackageUrls({ lines: "x" })).toEqual([]);
  });
});
