import { describe, expect, it } from "vitest";

import { busFollowing, freeCourseName, freeDepartures, freeDestination, localitiesThrough, stopLocality } from "./freeCourse.ts";
import { LINE_PACKAGE_FORMAT, type LinePackage, type Service, type TripRow } from "./network.ts";

// Invented line: two variants from Aywaille to Liège, one through Banneux, one through Sprimont.
const weekdays: Service = { id: "wk", days: "1111100", start: "20261201", end: "20261231", add: [], remove: [] };
const stop = (id: string, name: string) => ({ id, name, lat: 50.5, lon: 5.7, quai: null, parent: null, parent_name: null });

function pkg(trips: TripRow[]): LinePackage {
  return {
    format: LINE_PACKAGE_FORMAT,
    source: { operator: "TEC", attribution: "t", portal_url: "https://example.invalid", licence: "CC BY 4.0", licence_url: "https://example.invalid", modified: "m", feed_version: "1", feed_start: "20261201", feed_end: "20261231" },
    route: { id: "r64", short_name: "64", long_name: "Test", color: "FFCD00", text_color: "000000" },
    stops: [stop("a", "AYWAILLE Gare SNCB"), stop("b", "BANNEUX Eglise"), stop("s", "SPRIMONT Centre"), stop("l", "LIEGE Gare des Guillemins - Quai C")],
    patterns: [
      { dir: 1, stops: ["a", "b", "l"], dist_m: [0, 5000, 20000], shape: "" },
      { dir: 1, stops: ["a", "s", "l"], dist_m: [0, 6000, 21000], shape: "" },
    ],
    time_profiles: [[0, 600, 2400]],
    headsigns: ["LIEGE Gare des Guillemins"],
    services: [weekdays],
    trips_columns: ["pattern", "profile", "start_s", "service", "headsign", "block_id", "trip_id", "trip_short_name"],
    trips,
  };
}

const line = pkg([
  [0, 0, 13 * 3600 + 600, 0, 0, "B1", "t1", "18"],
  [1, 0, 14 * 3600, 0, 0, "B2", "t2", "20"],
  [0, 0, 15 * 3600, 0, 0, "B1", "t3", "22"],
  [0, 0, 22 * 3600, 0, 0, "B1", "t4", "30"],
]);

function must<T>(v: T | undefined): T {
  if (v === undefined) throw new Error("missing");
  return v;
}

describe("free courses", () => {
  it("names localities as shown and lists those driven through", () => {
    expect(stopLocality("LIEGE Gare des Guillemins - Quai C")).toBe("Liège");
    expect(localitiesThrough(["AYWAILLE Gare SNCB", "AYWAILLE Place", "BANNEUX Eglise", "LIEGE Gare des Guillemins"])).toEqual(["Banneux"]);
  });

  it("lists the day's departures from a time, with the place that tells variants apart", () => {
    const list = freeDepartures([line], "20261218", { fromSec: 13 * 3600 + 600 });
    expect(list.map(freeCourseName)).toEqual(["64-18", "64-20", "64-22", "64-30"]);
    expect(freeDestination(must(list[0]))).toBe("Liège, Gare des Guillemins via Banneux");
    expect(freeDestination(must(list[1]))).toBe("Liège, Gare des Guillemins via Sprimont");
  });

  it("keeps a course that left a little earlier, and none on a day without service", () => {
    expect(freeDepartures([line], "20261218", { fromSec: 13 * 3600 + 1200 }).map(freeCourseName)[0]).toBe("64-18");
    expect(freeDepartures([line], "20261218", { fromSec: 13 * 3600 + 1800 }).map(freeCourseName)[0]).toBe("64-20");
    expect(freeDepartures([line], "20261219")).toEqual([]);
  });

  it("finds a course by the places typed, accents and case aside", () => {
    expect(freeDepartures([line], "20261218", { query: "guillemins sprimont" }).map(freeCourseName)).toEqual(["64-20"]);
    expect(freeDepartures([line], "20261218", { query: "Liège BANNEUX" }).map(freeCourseName)).toEqual(["64-18", "64-22", "64-30"]);
  });

  it("follows the same bus until a long gap", () => {
    const [first] = freeDepartures([line], "20261218");
    expect(busFollowing([line], "20261218", must(first)).map(freeCourseName)).toEqual(["64-22"]);
  });
});
