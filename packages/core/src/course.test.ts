import { describe, expect, it } from "vitest";

import { DEPOT_ROUTES, findCourseTrip, parseCourse, routeLineCode } from "./course.ts";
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
  const R64 = "gr:tec:L0064-24183";
  const R65 = "gr:tec:L0065-24185";
  const l64 = line("64", R64, [
    [0, 0, 25_200, 0, 0, "B1", "t1", "12"], // 07:00
    [0, 0, 28_800, 0, 0, "B1", "t2", "14"], // 08:00
  ]);

  it("finds the single trip carrying that line and number", () => {
    const m = findCourseTrip([l64], "64-14", MONDAY, 28_800);
    expect(m.status).toBe("found");
    if (m.status !== "found") return;
    expect(m.trip.id).toBe("t2");
    expect(m.pkg.route.id).toBe(R64);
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

  it("uses the start time only to break a tie between two trips with the same number", () => {
    // Same route, same trip number twice on one day: never pick one blindly.
    const twice = line("64", R64, [
      [0, 0, 25_200, 0, 0, "B1", "a1", "5"],
      [0, 0, 30_000, 0, 0, "B2", "b1", "5"],
    ]);
    expect(findCourseTrip([twice], "64-5", MONDAY)).toEqual({ status: "ambiguous", count: 2 });
    const m = findCourseTrip([twice], "64-5", MONDAY, 30_000);
    expect(m.status).toBe("found");
    if (m.status === "found") expect(m.trip.id).toBe("b1");
    expect(findCourseTrip([twice], "64-5", MONDAY, 12_345)).toEqual({ status: "ambiguous", count: 2 });
  });

  it("knows the depot lines by route_id", () => {
    expect(DEPOT_ROUTES).toEqual({
      "64": R64,
      "65": R65,
      "362": "gr:tec:L0362-24188",
      "465": "gr:tec:L0465-24189",
      "265": "gr:tec:L0265-20222",
      "389": "gr:tec:L0389-24121",
    });
  });

  it("never attaches a course to another route that shares the line number", () => {
    // Wallonia has four "65": only the depot's route may carry the course.
    const other65 = line("65", "gr:tec:C0065-21267", [[0, 0, 25_200, 0, 0, "X1", "x1", "12"]]);
    const depot65 = line("65", R65, [[0, 0, 25_200, 0, 0, "B1", "d1", "12"]]);
    expect(findCourseTrip([other65], "65-12", MONDAY)).toEqual({ status: "unknown-line", line: "65" });
    const m = findCourseTrip([other65, depot65], "65-12", MONDAY, 25_200);
    expect(m.status).toBe("found");
    if (m.status !== "found") return;
    expect(m.trip.id).toBe("d1");
    expect(m.pkg.route.id).toBe(R65);
  });

  it("reports a line number outside the depot table as unknown", () => {
    const l10 = line("10", "gr:tec:L0010-11111", [[0, 0, 25_200, 0, 0, "B1", "t1", "5"]]);
    expect(findCourseTrip([l10], "10-5", MONDAY)).toEqual({ status: "unknown-line", line: "10" });
  });

  it("selects the mapped route, not another route with the same number", () => {
    // Wallonia has six "10": a custom table must pick its own, by route_id.
    const other10 = line("10", "gr:tec:N0010-22222", [[0, 0, 25_200, 0, 0, "X1", "x1", "5"]]);
    const l10 = line("10", "gr:tec:L0010-11111", [[0, 0, 25_200, 0, 0, "B1", "t1", "5"]]);
    const m = findCourseTrip([other10, l10], "10-5", MONDAY, undefined, { "10": "gr:tec:L0010-11111" });
    expect(m.status).toBe("found");
    if (m.status !== "found") return;
    expect(m.trip.id).toBe("t1");
    expect(m.pkg.route.id).toBe("gr:tec:L0010-11111");
  });

  it("keeps matching when TEC republishes a depot route under a new suffix", () => {
    const refreshed = line("64", "gr:tec:L0064-30001", [[0, 0, 25_200, 0, 0, "B1", "n1", "12"]]);
    const m = findCourseTrip([refreshed], "64-12", MONDAY);
    expect(m.status).toBe("found");
    if (m.status === "found") expect(m.trip.id).toBe("n1");
  });

  it("never takes another region's line with the same number for a depot line", () => {
    // Real route_ids of the other "65" in the TEC feed.
    const others = ["gr:tec:B0065-21803", "gr:tec:C0065-21267", "gr:tec:N2650-23199"].map((id) =>
      line("65", id, [[0, 0, 25_200, 0, 0, "X1", `x-${id}`, "12"]]),
    );
    expect(findCourseTrip(others, "65-12", MONDAY)).toEqual({ status: "unknown-line", line: "65" });
  });

  it("reduces a route_id to its stable line code", () => {
    expect(routeLineCode("gr:tec:L0065-24185")).toBe("gr:tec:L0065");
    expect(routeLineCode("gr:tec:L0065")).toBe("gr:tec:L0065");
  });
});
