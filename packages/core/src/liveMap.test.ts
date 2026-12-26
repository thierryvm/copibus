import { expect, it } from "vitest";
import { busWay, mapBuses } from "./liveMap.ts";
import type { LiveVehicle } from "./realtime.ts";

const now = Date.parse("2026-12-26T17:46:00+01:00");
const bus = (over: Partial<LiveVehicle>): LiveVehicle => ({ line: "65", route: "gr_tec_L0065_24185", trip: "t1", lat: 50.5, lon: 5.6, bearing: 90, recordedAt: "2026-12-26T17:45:45+01:00", ...over });
const show = (...vehicles: LiveVehicle[]) => mapBuses({ at: "", vehicles }, new Set(["gt_tec_mine_1"]), now);

it("shows the buses of the depot's lines with their heading", () => {
  expect(show(bus({}))).toEqual([{ line: "65", lat: 50.5, lon: 5.6, bearing: 90 }]);
  expect(show(bus({ route: "gr_tec_L0065_99999" }))).toHaveLength(1);
  expect(mapBuses(null, new Set(), now)).toEqual([]);
});

it("leaves out another region's 65, the driver's own bus, and positions too old or undated", () => {
  expect(show(bus({ route: "gr_tec_B0065_1" }), bus({ trip: "gt_tec_mine_1" }), bus({ recordedAt: "2026-12-26T17:40:00+01:00" }), bus({ recordedAt: "" }))).toEqual([]);
});

it("says whether the other bus is ahead or behind, from the way the driver heads", () => {
  const me = [50.5, 5.6] as const;
  const north = [50.51, 5.6] as const;
  expect(busWay(me, 0, north)).toMatchObject({ side: "devant" });
  expect(busWay(me, 350, north).side).toBe("devant");
  expect(busWay(me, 180, north).side).toBe("derrière");
  expect(busWay(me, 270, north).side).toBe("à droite");
  expect(busWay(me, 90, north).side).toBe("à gauche");
  expect(Math.round(busWay(me, 0, north).metres / 100)).toBe(11);
});
