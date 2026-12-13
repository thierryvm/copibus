/**
 * Lists every roundabout maneuver of maneuvers.json with its position on the
 * GTFS pattern shape, so each announced exit can be checked against the map.
 * Usage: node scripts/maneuvers/list-roundabouts.ts [routeFilter]
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { decodePolyline, parseLinePackage, parseNetworkIndex, pointAlong } from "../../packages/core/src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const dataDir = join(root, "apps", "app", "public", "data");
const readJson = (file: string): unknown => JSON.parse(readFileSync(join(dataDir, file), "utf8"));
const filter = process.argv[2] ?? "";

const index = parseNetworkIndex(readJson("index.json"));
const man = readJson("maneuvers.json") as {
  lines: Record<string, Record<string, { maneuvers: { type: number; along: number; street: string | null; exit?: number }[] }>>;
};
for (const [routeId, patterns] of Object.entries(man.lines)) {
  if (!routeId.includes(filter)) continue;
  const entry = index.lines.find((l) => l.route_id === routeId);
  if (!entry) continue;
  const pkg = parseLinePackage(readJson(entry.file));
  for (const [p, { maneuvers }] of Object.entries(patterns)) {
    const pattern = pkg.patterns[Number(p)];
    if (!pattern) continue;
    const line = decodePolyline(pattern.shape);
    for (const m of maneuvers) {
      if (m.type !== 26) continue;
      const at = pointAlong(line, m.along);
      if (!at) continue;
      console.log([routeId, pkg.route.short_name, p, m.along, m.exit ?? "", m.street ?? "", at[0].toFixed(5), at[1].toFixed(5)].join("\t"));
    }
  }
}
