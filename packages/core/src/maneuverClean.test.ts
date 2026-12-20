import { describe, expect, it } from "vitest";
import { haversine, pointAlong, type LatLon } from "./geo.ts";
import { maneuverPhrase, type TurnManeuver } from "./guidance.ts";
import { cleanManeuvers, uTurnsOf } from "./maneuverClean.ts";

/** A polyline from legs of [bearing in degrees, metres], starting near Banneux. */
function walk(legs: readonly (readonly [number, number])[]): LatLon[] {
  let [lat, lon] = [50.54, 5.74];
  const pts: LatLon[] = [[lat, lon]];
  for (const [bearing, metres] of legs) {
    for (let d = 0; d < metres; d += 5) {
      const r = (bearing * Math.PI) / 180;
      lat += (Math.cos(r) * 5) / 111_195;
      lon += (Math.sin(r) * 5) / (111_195 * Math.cos((lat * Math.PI) / 180));
      pts.push([lat, lon]);
    }
  }
  return pts;
}

/** Metres along the line to its vertex `p`. */
function distanceTo(line: readonly LatLon[], p: LatLon): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) {
    total += haversine(line[i - 1] as LatLon, line[i] as LatLon);
    if (line[i] === p) return total;
  }
  return total;
}

const m = (type: number, along: number, street: string | null = null): TurnManeuver => ({ type, along, street });

describe("cleanManeuvers", () => {
  it("moves a turn put on the wrong pass of a street driven twice", () => {
    // East 300 m, north 200 m, west 100 m, south 200 m (back on the first street), east 400 m.
    const line = walk([[90, 300], [0, 200], [270, 100], [180, 200], [90, 400]]);
    // Valhalla's order: left at 300 (north), left at 500 (west), left at 600 (south), left at 800 (east).
    // The build placed the first one on the second pass (the bus drives over
    // that corner again at 900 m): out of order, it goes back to 300.
    const res = cleanManeuvers(line, [m(15, 900, "Place du Village"), m(15, 500), m(15, 600), m(15, 800, "Rue Voie Mihet")]);
    expect(res.maneuvers.map((x) => x.along)).toEqual([300, 500, 600, 800]);
    expect(res.maneuvers[0]?.street).toBe("Place du Village");
  });

  it("drops a left and a right a few metres apart on a straight road", () => {
    const line = walk([[180, 600]]);
    const res = cleanManeuvers(line, [m(9, 300), m(15, 310, "Rue Henri Simon")]);
    expect(res.maneuvers).toEqual([]);
  });

  it("keeps a real jog: right, then left 30 m on", () => {
    const line = walk([[90, 300], [180, 30], [90, 300]]);
    const res = cleanManeuvers(line, [m(10, 300, "Place Joseph Thiry"), m(15, 330, "N30")]);
    expect(res.maneuvers.map((x) => x.type)).toEqual([10, 15]);
  });

  it("drops a turn whose side the line contradicts", () => {
    const line = walk([[90, 300], [0, 300]]);
    const res = cleanManeuvers(line, [m(10, 300, "Rue de la Reffe")]);
    expect(res.maneuvers).toEqual([]);
  });

  it("says 'légèrement' where the road only bears", () => {
    const line = walk([[45, 300], [55, 300]]);
    const res = cleanManeuvers(line, [m(10, 300, "Rue de l'Esplanade")]);
    expect(res.maneuvers.map((x) => x.type)).toEqual([9]);
  });

  it("replaces the turns of a U-turn by one 'demi-tour'", () => {
    const line = walk([[90, 400], [270, 400]]);
    expect(uTurnsOf(line)).toHaveLength(1);
    const res = cleanManeuvers(line, [m(10, 395, "Rue du Stade"), m(15, 400, "Rue du Pont"), m(10, 405)]);
    expect(res.maneuvers).toHaveLength(1);
    const [u] = res.maneuvers;
    expect(u?.type).toBe(13);
    expect(Math.abs((u?.along ?? 0) - 400)).toBeLessThanOrEqual(10);
    expect(maneuverPhrase(u as TurnManeuver)).toBe("fais demi-tour");
  });

  it("does not take a hairpin bend for a U-turn", () => {
    // A hairpin: the road comes back 60 m to the side, not on itself.
    const line = walk([[90, 400], [0, 60], [270, 400]]);
    expect(uTurnsOf(line)).toEqual([]);
  });

  it("turns Valhalla's U-turn on a sharp corner into a sharp turn", () => {
    const line = walk([[0, 300], [150, 300]]);
    const res = cleanManeuvers(line, [m(12, 300, "N678")], { uTurns: false });
    expect(res.maneuvers.map((x) => x.type)).toEqual([11]);
  });

  it("applies the known fixes by place and street", () => {
    // A line through the Banneux Esplanade junction, heading south-west.
    const at: LatLon = [50.5369, 5.7363];
    const line: LatLon[] = [
      [at[0] + 0.002, at[1] + 0.003],
      at,
      [at[0] - 0.002, at[1] - 0.0025],
    ];
    // 200 m before the junction: not the place, left alone
    const res = cleanManeuvers(line, [m(15, 100, "Avenue Nusbaum")]);
    const atJunction = cleanManeuvers(line, [m(15, Math.round(distanceTo(line, at)), "Avenue Nusbaum")]);
    expect(atJunction.maneuvers[0]).toEqual(m(16, Math.round(distanceTo(line, at)), "Rue des Fawes"));
    expect(res.changes.some((c) => c.startsWith("fixed"))).toBe(false);
  });

  it("leaves good maneuvers alone", () => {
    const line = walk([[90, 300], [0, 300], [90, 300]]);
    const ms = [m(15, 300, "Rue A"), m(10, 600, "Rue B"), m(26, 800)];
    const res = cleanManeuvers(line, ms);
    expect(res.maneuvers).toEqual(ms);
    expect(res.changes).toEqual([]);
    expect(pointAlong(line, 0)).not.toBeNull();
  });
});
