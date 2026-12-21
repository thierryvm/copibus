import { describe, expect, it } from "vitest";
import { maneuverPhrase, turnCall } from "./guidance.ts";
import {
  cleanPlaceQuery,
  latLonParam,
  parseLatLonParam,
  parsePhotonPlaces,
  remainingSeconds,
  searchKnownPlaces,
  shouldReroute,
  stopsReached,
  upcomingTurn,
  valhallaToNavRoute,
} from "./navRoute.ts";

import { VALHALLA_BANNEUX_LOUVEIGNE as fixture } from "./navRoute.fixture.ts";

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`no item ${i}`);
  return v;
}

describe("valhallaToNavRoute", () => {
  const route = valhallaToNavRoute(fixture);

  it("decodes the bus road and keeps Valhalla's time", () => {
    expect(route).not.toBeNull();
    if (!route) return;
    expect(route.line[0]?.[0]).toBeCloseTo(50.5414, 3);
    expect(route.lengthM).toBeGreaterThan(2900);
    expect(route.lengthM).toBeLessThan(3300);
    expect(route.durationS).toBe(358);
  });

  it("places the turns in order, without start and arrival, with the street names drivers read", () => {
    if (!route) throw new Error("no route");
    expect(route.maneuvers.map((m) => m.type)).toEqual([10, 10, 26, 27, 15, 24, 9]);
    const alongs = route.maneuvers.map((m) => m.along);
    expect([...alongs].sort((a, b) => a - b)).toEqual(alongs);
    expect(route.maneuvers[1]?.street).toBe("Avenue Paola");
    expect(maneuverPhrase(at(route.maneuvers, 2))).toBe("au rond-point, prends la 2e sortie vers Rue du Pérréon");
  });

  it("feeds Ève's turn calls like the precomputed ones", () => {
    if (!route) throw new Error("no route");
    const paola = at(route.maneuvers, 1);
    const call = turnCall(route.maneuvers, paola.along - 250, new Set());
    expect(call?.text).toBe("Dans 250 mètres, tourne à droite sur Avenue Paola.");
  });

  it("shows the next turn to make, skipping the silent ones", () => {
    if (!route) throw new Error("no route");
    const ring = at(route.maneuvers, 2);
    expect(upcomingTurn(route.maneuvers, ring.along - 100)).toEqual({ maneuver: ring, distM: 100 });
    // The ring's exit (27) says nothing: next comes the left turn.
    expect(upcomingTurn(route.maneuvers, ring.along + 20)?.maneuver.type).toBe(15);
    expect(upcomingTurn(route.maneuvers, route.lengthM)).toBeNull();
  });

  it("marks where each stop of a several-stop trip is reached", () => {
    if (!route) throw new Error("no route");
    const legs = (fixture as { trip: { legs: unknown[] } }).trip.legs;
    const twice = valhallaToNavRoute({ trip: { legs: [legs[0], legs[0]], summary: { time: 700 } } });
    if (!twice) throw new Error("no route");
    expect(twice.legEnds).toHaveLength(2);
    expect(at(twice.legEnds, 0)).toBe(at(route.legEnds, 0));
    expect(twice.lengthM).toBeGreaterThan(route.lengthM * 1.9);
    expect(stopsReached(twice, null)).toBe(0);
    expect(stopsReached(twice, at(twice.legEnds, 0) - 10)).toBe(1);
    expect(stopsReached(twice, twice.lengthM)).toBe(2);
  });

  it("refuses broken answers", () => {
    expect(valhallaToNavRoute(null)).toBeNull();
    expect(valhallaToNavRoute({ trip: { legs: [{ shape: "!!" }] } })).toBeNull();
    expect(valhallaToNavRoute({ trip: { legs: [] } })).toBeNull();
    expect(valhallaToNavRoute({ error: "No path could be found" })).toBeNull();
  });
});

describe("parsePhotonPlaces", () => {
  it("keeps places in the area, names streets with their number, drops duplicates", () => {
    const json = {
      features: [
        { geometry: { coordinates: [5.8086, 50.4889] }, properties: { name: "Rue Haftay", postcode: "4910", city: "Theux" } },
        { geometry: { coordinates: [5.8086, 50.4889] }, properties: { name: "Rue Haftay", postcode: "4910", city: "Theux" } },
        { geometry: { coordinates: [5.71, 50.51] }, properties: { street: "Place du Village", housenumber: "1", postcode: "4141", city: "Louveigné" } },
        { geometry: { coordinates: [2.35, 48.85] }, properties: { name: "Paris" } },
        { geometry: { coordinates: ["x", 50] }, properties: { name: "Bad" } },
        { properties: { name: "No geometry" } },
      ],
    };
    expect(parsePhotonPlaces(json)).toEqual([
      { name: "Rue Haftay", detail: "4910 Theux", lat: 50.4889, lon: 5.8086 },
      { name: "Place du Village 1", detail: "4141 Louveigné", lat: 50.51, lon: 5.71 },
    ]);
    expect(parsePhotonPlaces({ nope: 1 })).toEqual([]);
  });
});

describe("query checks", () => {
  it("cleans the search text and bounds it", () => {
    expect(cleanPlaceQuery("  rue\u0000 haftay \n ")).toBe("rue haftay");
    expect(cleanPlaceQuery("a")).toBeNull();
    expect(cleanPlaceQuery("x".repeat(121))).toBeNull();
    expect(cleanPlaceQuery(null)).toBeNull();
  });

  it("reads coordinates only inside the area", () => {
    expect(parseLatLonParam("50.5103,5.7116")).toEqual([50.5103, 5.7116]);
    expect(parseLatLonParam("48.85,2.35")).toBeNull();
    expect(parseLatLonParam("50.5;drop")).toBeNull();
    expect(parseLatLonParam("1e3,5")).toBeNull();
    expect(latLonParam([50.123456789, 5.7])).toBe("50.12346,5.70000");
  });
});

describe("on the road", () => {
  const route = { line: [], maneuvers: [], lengthM: 1000, durationS: 120, legEnds: [1000] };

  it("counts down the time with the distance", () => {
    expect(remainingSeconds(route, null)).toBe(120);
    expect(remainingSeconds(route, 500)).toBe(60);
    expect(remainingSeconds(route, 5000)).toBe(0);
  });

  it("reroutes only when clearly off the road for a while, not in a loop", () => {
    expect(shouldReroute(30, 0, 0, 60_000)).toBe(false);
    expect(shouldReroute(100, 55_000, 0, 60_000)).toBe(false);
    expect(shouldReroute(100, 50_000, 0, 60_000)).toBe(true);
    expect(shouldReroute(100, 50_000, 45_000, 60_000)).toBe(false);
  });

  it("finds known stops offline, accents and case aside", () => {
    const known = [
      { name: "Liège Guillemins", detail: "Arrêt TEC", lat: 50.62, lon: 5.56 },
      { name: "Aywaille Gare", detail: "Arrêt TEC", lat: 50.47, lon: 5.67 },
    ];
    expect(searchKnownPlaces("liege guil", known).map((p) => p.name)).toEqual(["Liège Guillemins"]);
    expect(searchKnownPlaces("  ", known)).toEqual([]);
  });
});
