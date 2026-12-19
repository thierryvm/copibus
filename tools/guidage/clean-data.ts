/**
 * Applies cleanManeuvers to the shipped maneuvers.json and deadheads.json in
 * place, without a Valhalla server: the order in the files is Valhalla's
 * driving order, which is all the cleaning needs. The build scripts do the
 * same on their next run.
 *
 * Usage: node tools/guidage/clean-data.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { cleanManeuvers, decodePolyline, parseLinePackage, parseNetworkIndex, type TurnManeuver } from "../../packages/core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = join(root, "apps", "app", "public", "data");
const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), "utf8"));
const index = parseNetworkIndex(readJson("index.json"));
const packages = new Map(index.lines.map((l) => [l.route_id, parseLinePackage(readJson(l.file))]));

const man = readJson("maneuvers.json") as { lines: Record<string, Record<string, { maneuvers: TurnManeuver[] }>> };
let changes = 0;
for (const [routeId, patterns] of Object.entries(man.lines)) {
  const pkg = packages.get(routeId);
  for (const [p, entry] of Object.entries(patterns)) {
    const shape = pkg?.patterns[Number(p)]?.shape;
    if (!shape) throw new Error(`${routeId} pattern ${p}: no shape`);
    const res = cleanManeuvers(decodePolyline(shape), entry.maneuvers);
    for (const c of res.changes) console.log(`${pkg?.route.short_name} ${routeId}:${p} ${c}`);
    changes += res.changes.length;
    entry.maneuvers = res.maneuvers;
  }
}
writeFileSync(join(dataDir, "maneuvers.json"), `${JSON.stringify(man)}\n`);

const dh = readJson("deadheads.json") as { deadheads: Record<string, { polyline: string; maneuvers: TurnManeuver[] }> };
for (const [key, d] of Object.entries(dh.deadheads)) {
  const res = cleanManeuvers(decodePolyline(d.polyline, 6), d.maneuvers, { uTurns: false });
  for (const c of res.changes) console.log(`${key} ${c}`);
  changes += res.changes.length;
  d.maneuvers = res.maneuvers;
}
writeFileSync(join(dataDir, "deadheads.json"), `${JSON.stringify(dh, null, 1)}\n`);
console.log(`${changes} changes`);
