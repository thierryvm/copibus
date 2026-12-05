import { describe, expect, it } from "vitest";

import { findCourseTrip, parseCourse } from "./course.ts";
import { LINE_PACKAGE_FORMAT, type LinePackage, type Service } from "./network.ts";

// Invented line and trips; the service shape mirrors the TEC feed.
const weekdays: Service = { id: "wk", days: "1111100", start: "20261201", end: "20261231", add: [], remove: [] };

function line(shortName: string, routeId: string, trips: LinePackage["trips"]): LinePackage {
  return {
    format: LINE_PACKAGE_FORMAT,
    source: {
      operator: "TEC",
      attribution: "test",
      portal_url: "https://example.invalid",
      licence: "CC BY 4.0",
      licence_url: "https://example.invalid",
      modified: "m",
      feed_version: "1",
      feed_start: "20261201",
      feed_end: "20261231",
    },
    route: { id: routeId, short_name: shortName, long_name: "Test", color: "000000", text_color: "FFFFFF" },
    stops: [
      { id: "a", name: "Alpha", lat: 50.5, lon: 5.7, quai: null, parent: null, parent_name: null },
      { id: "b", name: "Beta", lat: 50.51, lon: 5.7, quai: "D", parent: null, parent_name: null },
    ],
    patterns: [{ dir: 0, stops: ["a", "b"], dist_m: [0, 1100], shape: "" }],
    time_profiles: [[0, 600]],
    headsigns: ["Beta"],
    services: [weekdays],
    trips_columns: ["pattern", "profile", "start_s", "service", "headsign", "block_id", "trip_id", "trip_short_name"],
    trips,
  };
}

const MONDAY = "20261207";
const SATURDAY = "20261212";

describe("parseCourse", () => {
  it("splits line and trip number", () => {
    expect(parseCourse("64-12")).toEqual({ line: "64", number: "12" });
    expect(parseCourse(" 362-105 ")).toEqual({ line: "362", number: "105" });
  });

  it("rejects anything else", () => {
    expect(parseCourse("64")).toBeNull();
    expect(parseCourse("64-")).toBeNull();
    expect(parseCourse("64-1-2")).toBeNull();
    expect(parseCourse("")).toBeNull();
  });
});

describe("findCourseTrip", () => {
  const l64 = line("64", "r64", [
    [0, 0, 25_200, 0, 0, "B1", "t1", "12"], // 07:00
    [0, 0, 28_800, 0, 0, "B1", "t2", "14"], // 08:00
  ]);

  it("finds the single trip carrying that line and number", () => {
    const m = findCourseTrip([l64], "64-14", MONDAY, 28_800);
    expect(m.status).toBe("found");
    if (m.status !== "found") return;
    expect(m.trip.id).toBe("t2");
    expect(m.pkg.route.id).toBe("r64");
    expect(m.departsAtStart).toBe(true);
  });

  it("flags a trip that leaves at another time than the duty says", () => {
    const m = findCourseTrip([l64], "64-12", MONDAY, 25_500);
    expect(m.status).toBe("found");
    if (m.status !== "found") return;
    expect(m.departsAtStart).toBe(false);
  });

  it("finds nothing on a day the trip does not run", () => {
    expect(findCourseTrip([l64], "64-12", SATURDAY).status).toBe("none");
  });

  it("finds nothing for a number the line does not have", () => {
    expect(findCourseTrip([l64], "64-99", MONDAY).status).toBe("none");
  });

  it("reports a line that is not loaded", () => {
    expect(findCourseTrip([l64], "65-12", MONDAY)).toEqual({ status: "unknown-line", line: "65" });
  });

  it("reports a course it cannot read", () => {
    expect(findCourseTrip([l64], "HLP", MONDAY).status).toBe("invalid-course");
  });

  it("uses the start time only to break a tie between two lines with the same number", () => {
    // Two routes share the public number "10" in Wallonia: never pick one blindly.
    const a = line("10", "rA", [[0, 0, 25_200, 0, 0, "B1", "a1", "5"]]);
    const b = line("10", "rB", [[0, 0, 30_000, 0, 0, "B2", "b1", "5"]]);
    expect(findCourseTrip([a, b], "10-5", MONDAY)).toEqual({ status: "ambiguous", count: 2 });
    const m = findCourseTrip([a, b], "10-5", MONDAY, 30_000);
    expect(m.status).toBe("found");
    if (m.status === "found") expect(m.pkg.route.id).toBe("rB");
    expect(findCourseTrip([a, b], "10-5", MONDAY, 12_345)).toEqual({ status: "ambiguous", count: 2 });
  });
});
