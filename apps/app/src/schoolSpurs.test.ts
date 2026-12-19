import { describe, expect, it } from "vitest";
import {
  courseTurnarounds,
  decodePolyline,
  findTurnarounds,
  parseLinePackage,
  stopsAlong,
  turnCall,
  withTurnarounds,
  type TurnManeuver,
} from "@copibus/core";
import line389 from "../public/data/lines/gr_tec_L0389-24121.json";
import line64 from "../public/data/lines/gr_tec_L0064-24183.json";
import line65 from "../public/data/lines/gr_tec_L0065-24185.json";
import maneuvers from "../public/data/maneuvers.json";

/**
 * The 389 school course of the 204 (Beaufays → Nessonvaux, 07:45) goes up side
 * roads to schools and a quarry and comes back the same way. Thierry, 19/12:
 * Ève gave the plain line, not the spurs. Guards on the real shipped data.
 */
const pkg = parseLinePackage(line389);
const morning = pkg.patterns[0];
if (!morning) throw new Error("389 morning pattern missing");
const line = decodePolyline(morning.shape);
const names = morning.stops.map((id) => pkg.stops.find((s) => s.id === id)?.name ?? id);
const stops = names.map((name, i) => ({ stop: { name, lat: line[0]?.[0] ?? 0, lon: 0 }, i }));

describe("389 morning school course (204 NSA)", () => {
  const tips = findTurnarounds(line);

  it("finds the three U-turns of the shape", () => {
    expect(tips).toHaveLength(3);
  });

  it("names the stop served before each U-turn", () => {
    const along = morning.dist_m;
    const turns = courseTurnarounds(line, stops, along);
    expect(turns.map((t) => t.after)).toEqual(["PRAYON Fours à Chaux", "PRAYON La Brouck église", "FRAIPONT Ecole d'Havegnée"]);
  });

  it("says each U-turn and drops Valhalla's bogus turns around it", () => {
    const valhalla = (maneuvers.lines["gr:tec:L0389-24121"]["0"].maneuvers as TurnManeuver[]).slice();
    const turns = withTurnarounds(valhalla, courseTurnarounds(line, stops, morning.dist_m));
    const uturns = turns.filter((m) => m.type === 100);
    expect(uturns).toHaveLength(3);
    // Four turns at one spot near La Brouck église were one U-turn.
    expect(turns.filter((m) => Math.abs(m.along - (tips[1] ?? 0)) < 40)).toHaveLength(1);
    const first = uturns[0];
    if (!first) throw new Error("no U-turn");
    expect(turnCall(turns, first.along - 250, new Set())?.text).toBe("Dans 250 mètres, fais demi-tour au niveau de la carrière.");
    expect(uturns.map((u) => u.say)).toEqual([
      "fais demi-tour au niveau de la carrière",
      "fais demi-tour au carrefour de la rue de la Vesdre",
      "fais le tour du rond-point devant l'école d'Havegnée",
    ]);
  });

  it("places every stop in order along the shape", () => {
    const pos = stopsAlong(
      line,
      morning.stops.map((id) => {
        const s = pkg.stops.find((x) => x.id === id);
        if (!s) throw new Error(id);
        return { stop: s, arrival: 0, departure: 0 };
      }) as never,
    );
    for (let i = 1; i < pos.length; i++) expect(pos[i]).toBeGreaterThanOrEqual(pos[i - 1] ?? 0);
  });
});

describe("U-turns already in the maneuver file", () => {
  it("are said once, from the shape", () => {
    const tips = courseTurnarounds(line, stops, morning.dist_m);
    const tip = tips[0]?.along ?? 0;
    const file: TurnManeuver[] = [{ type: 13, along: tip + 90, street: null }, { type: 10, along: tip + 500, street: "Rue X" }];
    const turns = withTurnarounds(file, tips);
    expect(turns.filter((m) => Math.abs(m.along - tip) <= 150)).toEqual([{ type: 100, along: tip, street: "PRAYON Fours à Chaux", say: "fais demi-tour au niveau de la carrière" }]);
    expect(turns.some((m) => m.street === "Rue X")).toBe(true);
  });
});

describe("lines without school spurs", () => {
  it("finds no U-turn on the 64 and 65 (loops are not U-turns)", () => {
    for (const raw of [line64, line65]) {
      const p = parseLinePackage(raw);
      for (const pattern of p.patterns) expect(findTurnarounds(decodePolyline(pattern.shape))).toEqual([]);
    }
  });
});
