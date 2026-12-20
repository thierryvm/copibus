import { describe, expect, it } from "vitest";
import { parseTrips } from "./trips.ts";

const stop = { name: "Verviers-Central", detail: "Gare", lat: 50.588, lon: 5.862 };

describe("saved trips", () => {
  it("keeps whole, valid trips only", () => {
    const raw = JSON.stringify([
      { id: "a", name: "Navette SNCB", stops: [stop, { ...stop, name: "Pepinster" }], vehicle: "bus" },
      { id: "b", name: "Hors zone", stops: [{ ...stop, lat: 48.8, lon: 2.3 }], vehicle: "bus" },
      { id: "c", name: "Camion", stops: [stop], vehicle: "truck" },
      { id: "d", name: "Vide", stops: [], vehicle: "bus" },
      "junk",
    ]);
    expect(parseTrips(raw).map((t) => t.id)).toEqual(["a"]);
    expect(parseTrips("{not json")).toEqual([]);
    expect(parseTrips(null)).toEqual([]);
  });
});
