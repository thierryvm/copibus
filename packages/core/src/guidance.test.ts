import { describe, expect, it } from "vitest";
import { TURNAROUND, dropContradictedTurns, isAnnounced, lineBend, maneuverPhrase, nextTurn, turnCall, turnSign, type TurnManeuver } from "./guidance.ts";
import type { LatLon } from "./geo.ts";

const m = (type: number, along: number, street: string | null = null, exit?: number): TurnManeuver => ({
  type,
  along,
  street,
  ...(exit !== undefined ? { exit } : {}),
});

describe("maneuverPhrase", () => {
  it("says turns with the street", () => {
    expect(maneuverPhrase(m(10, 0, "Rue de Liège"))).toBe("tourne à droite sur Rue de Liège");
    expect(maneuverPhrase(m(16, 0))).toBe("tourne légèrement à gauche");
    expect(maneuverPhrase(m(11, 0))).toBe("tourne franchement à droite");
  });

  it("says roundabout exits as ordinals", () => {
    expect(maneuverPhrase(m(26, 0, null, 1))).toBe("au rond-point, prends la 1re sortie");
    expect(maneuverPhrase(m(26, 0, "N30", 2))).toBe("au rond-point, prends la 2e sortie vers N30");
    expect(maneuverPhrase(m(26, 0))).toBe("entre dans le rond-point");
  });

  it("says ramps and forks", () => {
    expect(maneuverPhrase(m(18, 0, "E25"))).toBe("prends la bretelle à droite vers E25");
    expect(maneuverPhrase(m(23, 0))).toBe("garde la droite");
  });

  it("says a U-turn read from the GTFS shape, after its stop", () => {
    expect(maneuverPhrase(m(TURNAROUND, 0, "PRAYON Fours à Chaux"))).toBe("fais demi-tour après l'arrêt PRAYON Fours à Chaux");
    expect(maneuverPhrase(m(TURNAROUND, 0))).toBe("fais demi-tour");
  });

  it("stays silent on starts, continues, merges, U-turns and roundabout exits", () => {
    for (const type of [1, 4, 7, 8, 12, 22, 25, 27, 37]) {
      expect(maneuverPhrase(m(type, 0))).toBeNull();
      expect(isAnnounced(m(type, 0))).toBe(false);
    }
  });
});

describe("turnCall", () => {
  const route = [m(1, 0), m(10, 1000, "Rue Haute"), m(26, 1500, null, 3)];

  it("is silent far from any maneuver", () => {
    expect(turnCall(route, 200, new Set())).toBeNull();
  });

  it("makes the far call about 300 m before", () => {
    expect(turnCall(route, 710, new Set())).toEqual({ key: "1:far", text: "Dans 300 mètres, tourne à droite sur Rue Haute.", covers: [] });
  });

  it("makes each call once", () => {
    expect(turnCall(route, 750, new Set(["1:far"]))).toBeNull();
  });

  it("makes the near call within 80 m", () => {
    expect(turnCall(route, 940, new Set(["1:far"]))).toEqual({ key: "1:near", text: "Tourne à droite sur Rue Haute.", covers: [] });
  });

  it("skips a far call when already too close for it", () => {
    expect(turnCall(route, 900, new Set())).toBeNull();
  });

  it("moves on once the maneuver is behind", () => {
    const said = new Set(["1:far", "1:near"]);
    expect(turnCall(route, 1020, said)).toBeNull();
    expect(turnCall(route, 1250, said)).toEqual({ key: "2:far", text: "Dans 250 mètres, au rond-point, prends la 3e sortie.", covers: [] });
  });

  it("says a driving tip once, after the far call", () => {
    const hairpin = [{ ...m(10, 1000, "Rue de la Gare"), tip: "Épingle serrée : arrive au pas." }];
    expect(turnCall(hairpin, 700, new Set())).toEqual({
      key: "0:far",
      text: "Dans 300 mètres, tourne à droite sur Rue de la Gare. Épingle serrée : arrive au pas.",
      covers: [],
    });
    expect(turnCall(hairpin, 940, new Set(["0:far"]))).toEqual({ key: "0:near", text: "Tourne à droite sur Rue de la Gare.", covers: [] });
  });

  it("says the tip in the near call when the far call was skipped", () => {
    const hairpin = [{ ...m(10, 1000, "Rue de la Gare"), tip: "Épingle serrée : arrive au pas." }];
    expect(turnCall(hairpin, 940, new Set())).toEqual({
      key: "0:near",
      text: "Tourne à droite sur Rue de la Gare. Épingle serrée : arrive au pas.",
      covers: [],
    });
  });

  it("chains two close maneuvers in the near call", () => {
    const close = [m(15, 500), m(10, 540, "Rue Basse")];
    expect(turnCall(close, 440, new Set(["0:far"]))).toEqual({
      key: "0:near",
      text: "Tourne à gauche, puis tourne à droite sur Rue Basse.",
      covers: ["1:far", "1:near"],
    });
  });

  it("does not call a chained maneuver again on its own", () => {
    const close = [m(15, 500), m(10, 559)];
    // Far: only the first turn is called; the second waits for "puis".
    expect(turnCall(close, 220, new Set())?.key).toBe("0:far");
    expect(turnCall(close, 221, new Set(["0:far"]))).toBeNull();
    // Near call chains the second turn and settles its calls.
    const near = turnCall(close, 420, new Set(["0:far"]));
    expect(near?.covers).toEqual(["1:far", "1:near"]);
    const said = new Set(["0:far", "0:near", ...(near?.covers ?? [])]);
    for (const along of [421, 450, 500, 520, 550]) expect(turnCall(close, along, said)).toBeNull();
  });

  it("ignores maneuvers Ève does not announce", () => {
    expect(turnCall([m(8, 500), m(27, 520)], 480, new Set())).toBeNull();
  });
});

describe("turns checked against the bus's own line", () => {
  // 500 m north, then 500 m east: a right turn at about 556 m.
  const lRight: LatLon[] = [
    [50.53, 5.79],
    [50.535, 5.79],
    [50.535, 5.797],
  ];

  it("reads which way the line bends", () => {
    expect(lineBend(lRight, 556)).toBe("right");
    expect(lineBend(lRight, 200)).toBeNull(); // straight on
  });

  it("drops a turn said on the wrong side, keeps the rest", () => {
    const kept = dropContradictedTurns(lRight, [m(10, 556, "Rue juste"), m(15, 556, "Rue fausse"), m(26, 556, null, 2), m(16, 200)]);
    expect(kept.map((k) => k.street ?? k.type)).toEqual(["Rue juste", 26, 16]);
  });
});

describe("nextTurn (what the driving screen shows)", () => {
  const route = [m(1, 0), m(15, 1000), m(8, 1050), m(26, 1125, null, 1), m(10, 6000)];

  it("shows the next turn, its distance and the one right behind it", () => {
    expect(nextTurn(route, 820)).toEqual({
      sign: { icon: "left", label: "À gauche" },
      distance: 180,
      then: { icon: "roundabout", label: "Rond-point, 1re\u00a0sortie", exit: 1 },
    });
  });

  it("keeps the turn while the bus is in it, then moves on", () => {
    expect(nextTurn(route, 1010)?.distance).toBe(0);
    expect(nextTurn(route, 1020)).toMatchObject({ sign: { icon: "roundabout" }, distance: 105, then: null });
    expect(nextTurn(route, 6100)).toBeNull();
  });

  it("never shows a turn Ève keeps silent, and shows every one she says", () => {
    for (let type = 0; type <= TURNAROUND; type++) expect(turnSign(m(type, 0)) !== null).toBe(isAnnounced(m(type, 0)));
  });
});
