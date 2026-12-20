import { describe, expect, it } from "vitest";
import { busMotion, connectionBusLabel, isoDurationSeconds, lineOfRoute, nearestBus, nearestBusLabel, nearestBusSentence, parseLinesQuery, parseVehicleMonitoring, type LiveFeed, type LiveVehicle } from "./realtime.ts";

const activity = (line: string, lat: number, lon: number, recorded: string, extra: Record<string, unknown> = {}) => ({
  RecordedAtTime: recorded,
  MonitoredVehicleJourney: {
    LineRef: `BE:BMC:Line:${line}:`,
    FramedVehicleJourneyRef: { DatedVehicleJourneyRef: "BE:BMC:VehicleJourney:trip_1:" },
    VehicleRef: "BE:BMC:Vehicle:V101620_1:",
    VehicleLocation: { Latitude: lat, Longitude: lon },
    ...extra,
  },
});

const doc = {
  ServiceDelivery: {
    ResponseTimestamp: "2026-12-13T16:00:00+01:00",
    VehicleMonitoringDelivery: [
      {
        VehicleActivity: [
          activity("gr_tec_L0727_24310", 50.47, 5.69, "2026-12-13T15:59:40+01:00", { Delay: "PT2M", DestinationName: [{ value: "Louveigné" }] }),
          activity("gr_tec_L0727_99999", 50.85, 4.35, "2026-12-13T15:59:50+01:00"),
          activity("gr_tec_L0065_24185", 50.47, 5.7, "2026-12-13T15:59:50+01:00"),
          { MonitoredVehicleJourney: { LineRef: "BE:BMC:Line:gr_tec_L0064_1:" } },
          null,
        ],
      },
    ],
  },
};

describe("realtime", () => {
  it("reads the SIRI vehicles with a line and a position", () => {
    const f = parseVehicleMonitoring(doc);
    expect(f.at).toBe("2026-12-13T16:00:00+01:00");
    expect(f.vehicles).toHaveLength(3);
    expect(f.vehicles[0]).toMatchObject({ line: "727", route: "gr_tec_L0727_24310", trip: "trip_1", vehicle: "V101620_1", delaySec: 120, destination: "Louveigné" });
    expect(parseVehicleMonitoring(null).vehicles).toEqual([]);
  });

  it("reads line numbers and durations", () => {
    expect(lineOfRoute("gr:tec:L0065-24185")).toBe("65");
    expect(lineOfRoute("gr_tec_L0362_1")).toBe("362");
    expect(isoDurationSeconds("-PT45S")).toBe(-45);
    expect(isoDurationSeconds("PT1H2M3S")).toBe(3723);
    expect(isoDurationSeconds("P")).toBeUndefined();
  });

  it("checks the asked lines", () => {
    expect(parseLinesQuery("727, 165,727")).toEqual(["727", "165"]);
    expect(parseLinesQuery("")).toBeNull();
    expect(parseLinesQuery("727;drop")).toBeNull();
    expect(parseLinesQuery("1,2,3,4,5,6,7")).toBeNull();
  });

  it("takes the nearest fresh bus of the line, never one of the same number far away", () => {
    const f = parseVehicleMonitoring(doc);
    const now = Date.parse("2026-12-13T16:00:00+01:00");
    const b = nearestBus(f, "727", { lat: 50.48, lon: 5.69 }, now);
    expect(b?.vehicle.route).toBe("gr_tec_L0727_24310");
    expect(b && Math.round(b.metres / 100)).toBe(11);
    expect(b?.ageSec).toBe(20);
    expect(b && nearestBusLabel(b)).toBe("à 1,1 km, vu il y a 20 s");
    expect(b && nearestBusSentence("727", b)).toBe("Le bus de la 727 est à 1,1 kilomètre.");
    expect(nearestBus(f, "727", { lat: 50.48, lon: 5.69 }, now + 10 * 60_000)).toBeNull();
    expect(nearestBus(f, "165", { lat: 50.48, lon: 5.69 }, now)).toBeNull();
  });
});

describe("which way the colleague's bus goes", () => {
  const stop = { lat: 50.6, lon: 5.6 };
  const bus = (over: Partial<LiveVehicle>): LiveVehicle => ({ line: "65", route: "r", lat: 50.6, lon: 5.6, recordedAt: "2026-12-19T07:00:30+01:00", ...over });
  const now = Date.parse("2026-12-19T07:01:00+01:00");
  const feed = (vehicles: LiveVehicle[], at = "2026-12-19T07:00:30+01:00"): LiveFeed => ({ at, vehicles });

  it("leaves out a bus heading where the connection comes from", () => {
    const back = bus({ vehicle: "A", lat: 50.601, destination: "SPRIMONT Fond Leval" });
    const ours = bus({ vehicle: "B", lat: 50.61, destination: "LIEGE Guillemins" });
    expect(nearestBus(feed([back, ours]), "65", stop, now, { from: "Sprimont Fond Leval" })?.vehicle.vehicle).toBe("B");
    expect(nearestBus(feed([back, ours]), "65", stop, now)?.vehicle.vehicle).toBe("A");
  });

  const found = (f: LiveFeed) => {
    const b = nearestBus(f, "65", stop, now);
    if (!b) throw new Error("no bus");
    return b;
  };

  it("sees a bus come, stand, or drive away", () => {
    const before = feed([bus({ vehicle: "B", lat: 50.62, recordedAt: "2026-12-19T07:00:00+01:00" })], "2026-12-19T07:00:00+01:00");
    const coming = found(feed([bus({ vehicle: "B", lat: 50.61 })]));
    expect(busMotion(coming, stop, before)).toBe("approaching");
    const near = feed([bus({ vehicle: "B", lat: 50.605, recordedAt: "2026-12-19T07:00:00+01:00" })], "2026-12-19T07:00:00+01:00");
    const going = found(feed([bus({ vehicle: "B", lat: 50.61 })]));
    expect(busMotion(going, stop, near)).toBe("leaving");
    expect(busMotion(found(feed([bus({ vehicle: "B", lat: 50.6005 })])), stop, null)).toBe("at-stop");
    // No earlier position: the heading decides (north of the stop, heading south = coming).
    expect(busMotion(found(feed([bus({ lat: 50.61, bearing: 180 })])), stop, null)).toBe("approaching");
    expect(busMotion(found(feed([bus({ lat: 50.61, bearing: 0 })])), stop, null)).toBe("leaving");
    expect(busMotion(found(feed([bus({ lat: 50.61 })])), stop, null)).toBe("unknown");
  });

  it("names the colleague's bus by its fleet number and says where it is", () => {
    const b = found(feed([bus({ vehicle: "V101620_1", lat: 50.61 })]));
    expect(connectionBusLabel("727", b, "approaching")).toBe("Bus 101620 (ligne 727) · à 1,1 km, vient vers l'arrêt · vu il y a 30 s");
    expect(connectionBusLabel("727", { ...b, metres: 40 }, "at-stop")).toBe("Bus 101620 (ligne 727) · à l'arrêt de correspondance · vu il y a 30 s");
    expect(connectionBusLabel("727", found(feed([bus({ lat: 50.61 })])), "leaving")).toBe("Bus de la ligne 727 · à 1,1 km, s'éloigne de l'arrêt · vu il y a 30 s");
  });
});
