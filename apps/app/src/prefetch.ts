import { planDayTiles, type LatLon, type Tile } from "@copibus/core";

/** Free vector tiles, no key, no cookie. The OSM attribution must stay visible. */
/** Light by default (streets and names readable); dark on demand for night driving. */
export const STYLE_DAY = "https://tiles.openfreemap.org/styles/liberty";
export const STYLE_NIGHT = "https://tiles.openfreemap.org/styles/dark";

/** Tiles fetched ahead for one day: the service worker keeps up to 1500 tile and glyph files. */
export const TILE_BUDGET = 1200;
const CONCURRENCY = 6;
/** Glyph ranges loaded ahead: Latin, accents included (é, è, à, ç, û…). */
const GLYPH_RANGES = ["0-255"];

/** What a MapLibre style needs besides its tiles. */
export interface StyleAssets {
  /** TileJSON documents of the vector sources, which give the tile URL template. */
  tileJsons: string[];
  sprites: string[];
  glyphs: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Font stacks written as plain lists; expressions are skipped (the map loads those itself). */
function fontStacks(layers: unknown): string[] {
  const stacks = new Set<string>();
  if (!Array.isArray(layers)) return [];
  for (const layer of layers) {
    if (!isRecord(layer) || !isRecord(layer.layout)) continue;
    const font = layer.layout["text-font"];
    if (Array.isArray(font) && font.length > 0 && font.every((f) => typeof f === "string")) stacks.add(font.join(","));
  }
  return [...stacks];
}

function spriteBases(sprite: unknown): string[] {
  if (typeof sprite === "string") return [sprite];
  if (!Array.isArray(sprite)) return [];
  return sprite.flatMap((s) => (isRecord(s) && typeof s.url === "string" ? [s.url] : []));
}

/** Reads a style document and lists the files MapLibre will ask for, tiles aside. */
export function styleAssets(style: unknown): StyleAssets {
  if (!isRecord(style)) return { tileJsons: [], sprites: [], glyphs: [] };
  const tileJsons = isRecord(style.sources)
    ? Object.values(style.sources).flatMap((s) =>
        isRecord(s) && s.type === "vector" && typeof s.url === "string" ? [s.url] : [],
      )
    : [];
  const sprites = spriteBases(style.sprite).flatMap((base) =>
    ["", "@2x"].flatMap((ratio) => [`${base}${ratio}.json`, `${base}${ratio}.png`]),
  );
  const glyphs =
    typeof style.glyphs === "string"
      ? fontStacks(style.layers).flatMap((stack) =>
          GLYPH_RANGES.map((range) => (style.glyphs as string).replace("{fontstack}", stack).replace("{range}", range)),
        )
      : [];
  return { tileJsons, sprites, glyphs };
}

/** The tile URL template of a TileJSON document, or null. */
export function tileTemplate(tileJson: unknown): string | null {
  if (!isRecord(tileJson) || !Array.isArray(tileJson.tiles)) return null;
  const first: unknown = tileJson.tiles[0];
  return typeof first === "string" ? first : null;
}

export function tileUrl(template: string, tile: Tile): string {
  return template.replace("{z}", String(tile.z)).replace("{x}", String(tile.x)).replace("{y}", String(tile.y));
}

export interface PrepareResult {
  /** Every file arrived and the whole corridor fitted the budget. */
  complete: boolean;
  failed: number;
  total: number;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Downloads what the drive needs, so the map still works without network:
 * both map styles, their sprites and fonts, and the tiles along the day's routes.
 * Requests go through the service worker, which keeps the answers.
 * `onProgress` receives a whole percentage.
 */
export async function prepareDay(lines: readonly (readonly LatLon[])[], onProgress: (percent: number) => void): Promise<PrepareResult> {
  let failed = 0;
  const urls = new Set<string>();
  const templates = new Set<string>();

  for (const styleUrl of [STYLE_DAY, STYLE_NIGHT]) {
    try {
      const assets = styleAssets(await getJson(styleUrl));
      for (const url of [...assets.sprites, ...assets.glyphs]) urls.add(url);
      for (const tileJsonUrl of assets.tileJsons) {
        try {
          const template = tileTemplate(await getJson(tileJsonUrl));
          if (template) templates.add(template);
          else failed += 1;
        } catch {
          failed += 1;
        }
      }
    } catch {
      failed += 1;
    }
  }

  const plan = planDayTiles(lines.filter((l) => l.length > 0), TILE_BUDGET);
  for (const template of templates) for (const tile of plan.tiles) urls.add(tileUrl(template, tile));

  const queue = [...urls];
  const total = queue.length;
  let done = 0;
  onProgress(0);
  async function worker(): Promise<void> {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      try {
        const response = await fetch(url);
        if (!response.ok) failed += 1;
        // Reading the body lets the service worker finish storing it.
        await response.arrayBuffer();
      } catch {
        failed += 1;
      }
      done += 1;
      onProgress(Math.floor((done / total) * 100));
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, total) }, worker));

  // Voices load lazily on some phones; asking once now makes them ready for the drive.
  try {
    window.speechSynthesis?.getVoices();
  } catch {
    // No speech on this device: the drive shows its text only.
  }

  onProgress(100);
  return { complete: failed === 0 && templates.size > 0 && plan.full, failed, total };
}
