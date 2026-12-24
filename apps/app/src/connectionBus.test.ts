import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  connectionState,
  connectionVerdict,
  parseLinePackage,
  partnerBus,
  partnerTrip,
  tripKey,
  type Connection,
  type LiveFeed,
  type LiveVehicle,
  type PartnerTrip,
} from "@copibus/core";

const line65 = parseLinePackage(JSON.parse(readFileSync(new URL("../public/data/lines/gr_tec_L0065-24185.json", import.meta.url), "utf8")));

// Holiday service 202, course 64-2 on 2026-12-24: the 65, trip 10, ends at Beaufays Route de Ninane at 06:50.
const ninane: Connection = { at: "06:52", stop: "Beaufays Route de Ninane", line: "65", trip: "10", time: "06:50", from: "Ninane" };
const YMD = "20261224";
const where = line65.stops.find((s) => s.name.includes("Route de Ninane"));
if (!where) throw new Error("no stop");

const at = (clock: string): number => {
  const [h = 0, m = 0, s = 0] = clock.split(":").map(Number);
  return h * 3600 + m * 60 + s;
};
const ms = (clock: string): number => Date.parse(`2026-12-24T00:00:00+01:00`) + at(clock) * 1000;
const iso = (clock: string): string => new Date(ms(clock)).toISOString();

const trip = (c: Connection): PartnerTrip => {
  const p = partnerTrip([line65], c, YMD, where);
  if (!p) throw new Error("no trip");
  return p;
};
const ours = trip(ninane);
/** The next 65 out of Liège, which Ève took for ours. */
const next = trip({ ...ninane, trip: "3", time: "07:07" });

const pointOf = (p: PartnerTrip, stop: number): { lat: number; lon: number } => {
  const s = p.stops[stop]?.stop;
  if (!s) throw new Error("no stop");
  return s;
};
const bus = (p: PartnerTrip, stop: number, clock: string): LiveVehicle => {
  const { lat, lon } = pointOf(p, stop);
  // The live feed writes the trip with underscores, and gives neither delay nor destination.
  return { line: "65", route: "gr_tec_L0065_24185", trip: tripKey(p.id), vehicle: `V${p.id}`, lat, lon, recordedAt: iso(clock) };
};
const feed = (clock: string, ...vehicles: LiveVehicle[]): LiveFeed => ({ at: iso(clock), vehicles });
const verdict = (clock: string, now: LiveFeed, last?: ReadonlyMap<string, LiveVehicle>) => {
  const state = connectionState(ninane, at(clock), partnerBus({ now, before: null, last }, ours, ms(clock), at(clock)));
  return { state, sentence: connectionVerdict(ninane, state).sentence };
};

describe("the connection's own bus", () => {
  it("is the sheet's trip, met where it ends", () => {
    expect(ours.at).toBe(ours.stops.length - 1);
    expect(ours.stops[ours.at]?.arrival).toBe(at("06:50"));
    expect(tripKey("gt:tec:56098547-L_PA_2026-26_SP_VA-Sem-Vac-42")).toBe("gt_tec_56098547_L_PA_2026_26_SP_VA_Sem_Vac_42");
    expect(partnerTrip([line65], { ...ninane, trip: undefined } as unknown as Connection, YMD, where)).toBeNull();
    expect(partnerTrip([line65], { ...ninane, trip: "999" }, YMD, where)).toBeNull();
    expect(partnerTrip([], ninane, YMD, where)).toBeNull();
    expect(partnerTrip([line65], ninane, YMD, { lat: 50.2, lon: 5.0 })).toBeNull();
  });

  it("never announces the next 65 once ours has ended its trip (2026-12-24, a wait of 15 minutes)", () => {
    const other = bus(next, 3, "06:51:30");
    const last = new Map([[tripKey(ours.id), bus(ours, ours.at, "06:50:20")]]);
    expect(verdict("06:51:40", feed("06:51:30", other), last)).toEqual({
      state: { kind: "arrived" },
      sentence: "La 65 est arrivée : prends ses voyageurs et tu peux y aller.",
    });
    // Never seen at all: the sheet's time alone, no other bus.
    expect(verdict("06:51:40", feed("06:51:30", other)).state).toEqual({ kind: "unsure", minutes: 1 });
    expect(verdict("06:49", feed("06:48:50", other)).state).toEqual({ kind: "due", minutes: 1 });
  });

  it("keeps a bus that drove off after its last stop as arrived once it leaves the feed", () => {
    // Off its route, half a kilometre away, a minute after the end of its trip.
    const off = { ...bus(ours, ours.at, "06:51"), lat: where.lat + 0.0045, lon: where.lon - 0.004 };
    expect(verdict("06:52", feed("06:51:50", bus(next, 3, "06:51:50")), new Map([[tripKey(ours.id), off]])).state).toEqual({ kind: "arrived" });
  });

  it("keeps a bus seen past the stop as gone once it leaves the feed", () => {
    const last = new Map([[tripKey(next.id), bus(next, next.stops.length - 5, "07:50")]]);
    const seen = partnerBus({ now: feed("07:55"), before: null, last }, next, ms("07:55"), at("07:55"));
    expect(seen?.motion).toBe("leaving");
  });

  it("takes a bus lost far from the stop, or long ago, for nothing", () => {
    const far = new Map([[tripKey(ours.id), bus(ours, 2, "06:49")]]);
    expect(verdict("06:52", feed("06:51:50"), far).state.kind).toBe("unsure");
    const old = new Map([[tripKey(ours.id), bus(ours, ours.at, "06:30")]]);
    expect(verdict("06:52", feed("06:51:50"), old).state.kind).toBe("unsure");
  });

  it("tells how late ours runs from where it is on its route", () => {
    const i = ours.at - 6;
    const planned = ours.stops[i]?.departure ?? 0;
    const late = planned + 4 * 60;
    const clock = `${Math.floor(late / 3600)}:${Math.floor((late % 3600) / 60)}:${late % 60}`;
    const { state } = verdict(clock, feed(clock, bus(next, 3, clock), bus(ours, i, clock)));
    const left = Math.round((at("06:54") - late) / 60);
    expect(state.kind).toBe("coming");
    expect(state.kind === "coming" && Math.abs(state.minutes - left)).toBeLessThanOrEqual(1);
  });

  it("sees ours at the stop, and forgets a position five minutes old", () => {
    expect(verdict("06:50:30", feed("06:50:20", bus(ours, ours.at, "06:50:20"))).state).toEqual({ kind: "here" });
    expect(verdict("06:56", feed("06:55:50", bus(ours, ours.at, "06:50:20"))).state.kind).toBe("unsure");
  });

  it("tells a bus that has gone past the stop from one that has yet to come", () => {
    const state = (stop: number, clock: string) =>
      connectionState(ninane, at(clock), partnerBus({ now: feed(clock, bus(next, stop, clock)), before: null }, next, ms(clock), at(clock)));
    expect(state(next.at - 4, "07:01").kind).toBe("coming");
    expect(state(next.stops.length - 5, "07:50").kind).toBe("gone");
  });

  it("waits for a bus standing at its first stop to leave at its time", () => {
    const seen = partnerBus({ now: feed("06:15", bus(ours, 0, "06:15")), before: null }, ours, ms("06:15"), at("06:15"));
    expect(seen).toMatchObject({ motion: "approaching", etaSec: at("06:50") });
  });

  it("off its route, says only what its positions show", () => {
    const astray = { ...bus(ours, 0, "06:40"), lat: 50.53, lon: 5.75 };
    const seen = partnerBus({ now: feed("06:40", astray), before: null }, ours, ms("06:40"), at("06:40"));
    expect(seen?.motion).toBe("unknown");
    expect(seen?.etaSec).toBeUndefined();
  });
});
