import { haversine, type LatLon } from "./geo.ts";

/** A web-mercator map tile. */
export interface Tile {
  z: number;
  x: number;
  y: number;
}

/** The tile that holds a point at zoom `z`. */
export function tileAt([lat, lon]: LatLon, z: number): Tile {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clampedLat * Math.PI) / 180;
  const x = Math.floor(((lon + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { z, x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)) };
}

/** Points along a line, never more than `stepM` metres apart. */
function densify(line: readonly LatLon[], stepM: number): LatLon[] {
  const out: LatLon[] = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[i];
    if (!a) continue;
    out.push(a);
    const b = line[i + 1];
    if (!b) continue;
    const parts = Math.ceil(haversine(a, b) / stepM);
    for (let k = 1; k < parts; k++) {
      const t = k / parts;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/**
 * Every tile the lines cross at each zoom, plus `buffer` tiles all around,
 * so the map still shows the streets beside the route. Sorted by zoom.
 */
export function corridorTiles(lines: readonly (readonly LatLon[])[], zooms: readonly number[], buffer: number): Tile[] {
  const seen = new Set<string>();
  const tiles: Tile[] = [];
  // 100 m is well below the width of a z16 tile (~380 m in Belgium).
  const points = lines.flatMap((line) => densify(line, 100));
  for (const z of [...zooms].sort((a, b) => a - b)) {
    const n = 2 ** z;
    for (const p of points) {
      const c = tileAt(p, z);
      for (let dx = -buffer; dx <= buffer; dx++) {
        for (let dy = -buffer; dy <= buffer; dy++) {
          const x = c.x + dx;
          const y = c.y + dy;
          if (x < 0 || y < 0 || x >= n || y >= n) continue;
          const key = `${z}/${x}/${y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          tiles.push({ z, x, y });
        }
      }
    }
  }
  return tiles;
}

export interface TilePlan {
  tiles: Tile[];
  /** False when the corridor was narrowed or the closest zoom dropped to stay within the budget. */
  full: boolean;
}

/**
 * The tiles to fetch ahead of a day of driving, within `budget` tiles.
 * Narrows the corridor, then drops the closest zoom, before giving up detail
 * silently: `full` says whether the whole plan fits.
 */
export function planDayTiles(lines: readonly (readonly LatLon[])[], budget: number, maxZoom = 14): TilePlan {
  const options: { zooms: number[]; buffer: number }[] = [
    { zooms: range(11, maxZoom), buffer: 1 },
    { zooms: range(11, maxZoom), buffer: 0 },
    { zooms: range(11, maxZoom - 1), buffer: 1 },
    { zooms: range(11, maxZoom - 1), buffer: 0 },
  ];
  for (const [i, option] of options.entries()) {
    const tiles = corridorTiles(lines, option.zooms, option.buffer);
    if (tiles.length <= budget) return { tiles, full: i === 0 };
  }
  // Even the smallest plan is too big: keep its first tiles, coarsest first.
  const last = options[options.length - 1];
  return { tiles: last ? corridorTiles(lines, last.zooms, last.buffer).slice(0, budget) : [], full: false };
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}
