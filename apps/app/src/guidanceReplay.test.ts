import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodePolyline,
  dropContradictedTurns,
  forwardNextStop,
  headingAlong,
  isApproaching,
  lineLength,
  matchFix,
  nextStopIndex,
  parseLinePackage,
  pointAlong,
  stopsAlong,
  turnCall,
  TURN_FAR_M,
  TURN_PASSED_M,
  type LatLon,
  type LineTrack,
  type StopTime,
  type TurnManeuver,
} from "@copibus/core";
import index from "../public/data/index.json";
import shippedTurns from "../public/data/maneuvers.json";

/**
 * Replays every shipped TEC pattern a driver can be guided on (not the
 * neighbours, which only answer for a colleague) with a noisy GPS (up to 12 m off, one fix
 * a second at 36 km/h), through the same matching driving mode uses, and checks
 * what Ève would say. Service 205 (16/12) and 203 (17/12): the map followed the
 * road but Ève named stops already passed and turns from the way back, around
 * the Banneux Esplanade and Place du Village, which the 64 drives out and back.
 */
const linesDir = join(__dirname, "../public/data/lines");
const packages = readdirSync(linesDir)
  .filter((f) => f.endsWith(".json") && !index.neighbours.some((l) => l.file === `lines/${f}`))
  .map((f) => parseLinePackage(JSON.parse(readFileSync(join(linesDir, f), "utf8"))));
const turnsOf = (shippedTurns as { lines: Record<string, Record<string, { maneuvers: TurnManeuver[] }>> }).lines;

const NOISE_M = 12;
const STEP_M = 10;

function noisy(p: LatLon, rnd: () => number): LatLon {
  const a = rnd() * 2 * Math.PI;
  const r = rnd() * NOISE_M;
  return [p[0] + (r * Math.cos(a)) / 110_574, p[1] + (r * Math.sin(a)) / (111_320 * Math.cos((p[0] * Math.PI) / 180))];
}

const patterns = packages.flatMap((pkg) =>
  pkg.patterns.map((pattern, index) => {
    const byId = new Map(pkg.stops.map((s) => [s.id, s]));
    const stops: StopTime[] = pattern.stops.flatMap((id) => {
      const stop = byId.get(id);
      return stop ? [{ stop, arrival: 0, departure: 0, dist_m: 0 }] : [];
    });
    const line = decodePolyline(pattern.shape);
    const raw = [...(turnsOf[pkg.route.id]?.[String(index)]?.maneuvers ?? [])].sort((a, b) => a.along - b.along);
    return { name: `${pkg.route.short_name} p${index}`, line, stops, turns: dropContradictedTurns(line, raw) };
  }),
);

describe("Ève on a noisy GPS, every shipped pattern", () => {
  it("has patterns to replay", () => {
    expect(patterns.length).toBeGreaterThan(50);
  });

  for (const p of patterns) {
    it(`${p.name}: never jumps to the other pass, never names a stop or a turn already behind`, () => {
      let seed = 11;
      const rnd = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
      const alongs = stopsAlong(p.line, p.stops);
      const total = lineLength(p.line);
      let track: LineTrack | null = null;
      let reached: number | null = null;
      const said = new Set<string>();
      let worst = 0;
      for (let s = 0, t = 0; s < total; s += STEP_M, t += 1000) {
        const truth = pointAlong(p.line, s);
        if (!truth) break;
        const proj = matchFix(p.line, noisy(truth, rnd), track, headingAlong(p.line, s), 10, t);
        expect(proj).not.toBeNull();
        if (!proj) return;
        track = { along: proj.along, time: t };
        worst = Math.max(worst, Math.abs(proj.along - s));

        const next = forwardNextStop(reached, nextStopIndex(p.stops, alongs, proj.along, 0));
        if (next !== null) reached = next;
        if (next !== null && isApproaching(p.stops, alongs, next, proj.along, 0)) {
          // The stop called is ahead of the bus, give or take the GPS error.
          expect(alongs[next] ?? 0).toBeGreaterThanOrEqual(s - 2 * NOISE_M - 15);
        }

        const call = turnCall(p.turns, proj.along, said);
        if (call) {
          for (const k of [call.key, ...call.covers]) said.add(k);
          const m = p.turns[Number(call.key.split(":")[0])];
          // The turn called is the one just ahead: not behind, not on the way back.
          expect(m && m.along - s).toBeGreaterThanOrEqual(-TURN_PASSED_M - 2 * NOISE_M);
          expect(m && m.along - s).toBeLessThanOrEqual(TURN_FAR_M + 2 * NOISE_M);
        }
      }
      expect(worst).toBeLessThan(60);
    });
  }
});
