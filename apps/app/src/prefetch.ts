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
  /** Every file is in the cache and the whole corridor fitted the budget. */
  complete: boolean;
  failed: number;
  total: number;
  /** A few stored files to look for later: if one is gone, the cache was cleared. */
  probes: string[];
}

/** Network calls give up after this long, so a dead connection cannot hang the preparation. */
export const FETCH_TIMEOUT_MS = 15_000;
/**
 * The app's own data files a drive reads, fetched with the map so the day also works
 * offline. The line packages are listed by the index: see `linePackageUrls`.
 */
export const DAY_DATA_FILES: readonly string[] = ["/data/index.json", "/data/duties.json", "/data/deadheads.json", "/data/maneuvers.json", "/data/speeds.json", "/data/streetview.json"];

/**
 * The line package files named by the network index, as same-origin data URLs.
 * Only plain relative names under `lines/` count: anything else is ignored.
 */
export function linePackageUrls(index: unknown): string[] {
  if (!isRecord(index) || !Array.isArray(index.lines)) return [];
  // The partners are the colleagues' lines, met at connections.
  const partners: unknown[] = Array.isArray(index.partners) ? index.partners : [];
  return [...(index.lines as unknown[]), ...partners].flatMap((line) =>
    isRecord(line) && typeof line.file === "string" && /^lines\/[\w.-]+\.json$/.test(line.file) ? [`/data/${line.file}`] : [],
  );
}

/** Files kept as proof that the cache still holds the day. */
const PROBE_COUNT = 4;

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** True when the day is ready: nothing failed, the map has tiles, and the corridor fitted. */
export function isComplete(failed: number, templateCount: number, tileCount: number, full: boolean): boolean {
  return failed === 0 && templateCount > 0 && tileCount > 0 && full;
}

/** The style files first, then tiles spread along the list, `count` at most. */
export function pickProbes(assets: readonly string[], tiles: readonly string[], count: number = PROBE_COUNT): string[] {
  const picked = assets.slice(0, Math.min(assets.length, Math.ceil(count / 2)));
  const left = count - picked.length;
  if (left <= 0 || tiles.length === 0) return picked;
  // Never below one tile, so a short list is not probed twice at the same tile.
  const step = Math.max(1, tiles.length / left);
  for (let i = 0; i < left && i < tiles.length; i += 1) {
    const tile = tiles[Math.floor(i * step)];
    if (tile !== undefined) picked.push(tile);
  }
  return picked;
}

/** The URLs that no cache holds. `match` is `caches.match` in the app, a fake in tests. */
export async function missingFromCache(urls: readonly string[], match: (url: string) => Promise<unknown>): Promise<string[]> {
  const found = await Promise.all(urls.map(async (url) => (await match(url).catch(() => undefined)) !== undefined));
  return urls.filter((_, i) => !found[i]);
}

function cacheMatcher(): ((url: string) => Promise<unknown>) | null {
  return typeof caches === "undefined" ? null : (url) => caches.match(url);
}

/** Fetches one file and reads its body, which lets the service worker finish storing it. */
async function download(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    await response.arrayBuffer();
    return response.ok;
  } catch {
    return false;
  }
}

/** Whether every probe of a ready day is still in the cache. True when the cache cannot be read. */
export async function probesPresent(probes: readonly string[]): Promise<boolean> {
  const match = cacheMatcher();
  if (!match || probes.length === 0) return true;
  return (await missingFromCache(probes, match)).length === 0;
}

/** Runs `task` on every item, a few at a time. */
async function inPool<T>(items: readonly T[], task: (item: T) => Promise<unknown>): Promise<void> {
  const queue = [...items];
  async function worker(): Promise<void> {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await task(item);
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
}

/**
 * Downloads what the drive needs, so the map still works without network:
 * the day's data files, both map styles, their sprites and fonts, and the tiles along the day's routes.
 * Requests go through the service worker, which keeps the answers; the cache is then
 * checked, and a missing file is asked once more before it counts as failed.
 * `onProgress` receives a whole percentage.
 */
export async function prepareDay(lines: readonly (readonly LatLon[])[], onProgress: (percent: number) => void): Promise<PrepareResult> {
  let failed = 0;
  const assets = new Set<string>();
  const templates = new Set<string>();

  for (const styleUrl of [STYLE_DAY, STYLE_NIGHT]) {
    try {
      const found = styleAssets(await getJson(styleUrl));
      for (const url of [...found.sprites, ...found.glyphs]) assets.add(url);
      for (const tileJsonUrl of found.tileJsons) {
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
  const tiles = new Set<string>();
  for (const template of templates) for (const tile of plan.tiles) tiles.add(tileUrl(template, tile));

  // The line packages hold the timetables: without them the day cannot open offline.
  const lineFiles: string[] = [];
  try {
    lineFiles.push(...linePackageUrls(await getJson("/data/index.json")));
  } catch {
    failed += 1;
  }

  const all = [...DAY_DATA_FILES, ...lineFiles, ...assets, ...tiles];
  const total = all.length;
  const failedUrls = new Set<string>();
  let done = 0;
  onProgress(0);
  await inPool(all, async (url) => {
    if (!(await download(url))) failedUrls.add(url);
    done += 1;
    onProgress(Math.min(99, Math.floor((done / total) * 100)));
  });

  // A 200 answer is not proof the service worker kept the file: look in the cache.
  const match = cacheMatcher();
  if (match) {
    for (const url of await missingFromCache(all, match)) failedUrls.add(url);
    const retry = [...failedUrls];
    await inPool(retry, download);
    failedUrls.clear();
    for (const url of await missingFromCache(retry, match)) failedUrls.add(url);
  }
  failed += failedUrls.size;

  // Voices load lazily on some phones; asking once now makes them ready for the drive.
  try {
    window.speechSynthesis?.getVoices();
  } catch {
    // No speech on this device: the drive shows its text only.
  }

  onProgress(100);
  return {
    complete: isComplete(failed, templates.size, plan.tiles.length, plan.full),
    failed,
    total,
    probes: pickProbes([...assets], [...tiles]),
  };
}
