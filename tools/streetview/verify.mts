/**
 * Builds apps/app/public/data/streetview.json with the Street View Image
 * Metadata API (free requests, never an image). See README.md.
 *
 *   GOOGLE_STREETVIEW_KEY=... node tools/streetview/verify.mts
 *
 * The API only takes the key in the URL: no URL is ever printed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { haversine, pointAlong, type LatLon } from "../../packages/core/src/geo.ts";
import { decodePolyline, parseLinePackage } from "../../packages/core/src/network.ts";

const DATA = new URL("../../apps/app/public/data/", import.meta.url);
const ENDPOINT = "https://maps.googleapis.com/maps/api/streetview/metadata";
/** Same limits as streetViews.test.ts: from the pole, and from the bus route. */
const MAX_FAR = 60;
const MAX_SIDE = 25;
/** Close enough to show the pole: no need to look for a closer view. */
const AT_POLE = 15;

type View = [pano: string, lat: number, lon: number];
interface Target { name: string; at: LatLon; shapes: LatLon[][] }
interface Metadata { status: string; copyright?: string; pano_id?: string; location?: { lat: number; lng: number } }

const key = process.env["GOOGLE_STREETVIEW_KEY"];
if (!key) throw new Error("GOOGLE_STREETVIEW_KEY is not set");

const read = (file: string): unknown => JSON.parse(readFileSync(new URL(file, DATA), "utf8"));
const cache = new Map<string, Promise<Metadata>>();
let requests = 0;

async function call(query: string): Promise<Metadata> {
  for (let attempt = 1; ; attempt++) {
    requests++;
    let status = "NETWORK_ERROR";
    try {
      const res = await fetch(`${ENDPOINT}?${query}&key=${encodeURIComponent(key as string)}`);
      const body = (await res.json()) as Metadata;
      if (["OK", "ZERO_RESULTS", "NOT_FOUND"].includes(body.status)) return body;
      status = body.status;
    } catch {
      // The error message may hold the URL, so it is dropped.
    }
    if (attempt === 4 || status === "REQUEST_DENIED") throw new Error(`Street View metadata: ${status}`);
    await new Promise((done) => setTimeout(done, attempt * 2000));
  }
}

function metadata(query: string): Promise<Metadata> {
  let answer = cache.get(query);
  if (!answer) cache.set(query, (answer = call(query)));
  return answer;
}

/** Google's own car only: visitors' photos carry their name and a longer ID. */
const isRoadView = (m: Metadata): boolean =>
  m.status === "OK" && /^© (\d{4} )?Google$/.test(m.copyright ?? "") && /^[\w-]{22}$/.test(m.pano_id ?? "");

/** Distance to the line, and how far along it the closest point is. */
function project(p: LatLon, line: readonly LatLon[]): { side: number; along: number } {
  const k = Math.cos((p[0] * Math.PI) / 180);
  const xy = (q: LatLon) => [(q[1] - p[1]) * 111_195 * k, (q[0] - p[0]) * 111_195] as const;
  let best = { side: Infinity, along: 0 };
  let walked = 0;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1] as LatLon;
    const b = line[i] as LatLon;
    const [ax, ay] = xy(a);
    const [bx, by] = xy(b);
    const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = len2 > 0 ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len2)) : 0;
    const side = Math.hypot(ax + t * (bx - ax), ay + t * (by - ay));
    if (side < best.side) best = { side, along: walked + t * haversine(a, b) };
    walked += haversine(a, b);
  }
  return best;
}

function usable(m: Metadata, target: Target): { view: View; far: number } | null {
  if (!isRoadView(m) || !m.location || !m.pano_id) return null;
  const at: LatLon = [m.location.lat, m.location.lng];
  const far = haversine(at, target.at);
  const side = Math.min(...target.shapes.map((shape) => project(at, shape).side));
  if (far > MAX_FAR || side > MAX_SIDE) return null;
  return { view: [m.pano_id, Number(at[0].toFixed(6)), Number(at[1].toFixed(6))], far };
}

const near = (p: LatLon, radius: number) => `location=${p[0].toFixed(6)},${p[1].toFixed(6)}&radius=${radius}&source=outdoor`;

/** The road view closest to the pole: at the pole, else along the route around it. */
async function search(target: Target): Promise<{ view: View; far: number } | null> {
  const direct = usable(await metadata(near(target.at, 50)), target);
  if (direct && direct.far <= AT_POLE) return direct;
  const points = new Map<string, LatLon>();
  for (const shape of target.shapes) {
    const { along } = project(target.at, shape);
    for (let offset = -55; offset <= 55; offset += 5) {
      const p = pointAlong(shape, along + offset);
      if (p) points.set(near(p, 8), p);
    }
  }
  const found = await Promise.all([...points.keys()].map(async (q) => usable(await metadata(q), target)));
  const all = [direct, ...found].filter((c) => c !== null).sort((a, b) => a.far - b.far);
  return all[0] ?? null;
}

const index = read("index.json") as { lines: { file: string }[] };
const targets = new Map<string, Target>();
for (const line of index.lines) {
  const pkg = parseLinePackage(read(line.file));
  const stops = new Map(pkg.stops.map((s) => [s.id, s]));
  for (const pattern of pkg.patterns) {
    const shape = decodePolyline(pattern.shape);
    for (const id of pattern.stops) {
      const stop = stops.get(id);
      if (!stop) continue;
      const target = targets.get(id) ?? { name: stop.name, at: [stop.lat, stop.lon] as const, shapes: [] };
      target.shapes.push(shape);
      targets.set(id, target);
    }
  }
}

const previous = (read("streetview.json") as { stops: Record<string, View | null> }).stops;
const out: Record<string, View | null> = {};
const report = { kept: 0, found: 0, none: [] as string[] };
for (const [id, target] of [...targets].sort(([a], [b]) => (a < b ? -1 : 1))) {
  // A view already shipped stays while it exists, passes the checks and stands at the pole.
  const old = previous[id];
  const still = old ? usable(await metadata(`pano=${encodeURIComponent(old[0])}`), target) : null;
  if (old && still && still.far <= AT_POLE) {
    out[id] = old;
    report.kept++;
    continue;
  }
  const best = await search(target);
  out[id] = old && still && (!best || still.far <= best.far) ? old : (best?.view ?? null);
  if (old && out[id]?.[0] !== old[0]) console.log(`replaced: ${id} ${target.name}`);
  if (out[id]) report.found++;
  else report.none.push(`${id} ${target.name}`);
}

const rows = Object.entries(out).map(([id, v]) => `  ${JSON.stringify(id)}: ${JSON.stringify(v)}`);
const checked = new Date().toISOString().slice(0, 10);
writeFileSync(
  new URL("streetview.json", DATA),
  `{\n "format": "copibus-streetview/1",\n "checked": "${checked}",\n "stops": {\n${rows.join(",\n")}\n }\n}\n`,
);
console.log(`stops ${targets.size}, kept ${report.kept}, found ${report.found}, no road view ${report.none.length}, requests ${requests}`);
for (const line of report.none) console.log(`no road view: ${line}`);
