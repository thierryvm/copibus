import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { busFollowing, freeCourseName, freeDepartures, freeDestination, parseLinePackage, parseNetworkIndex } from "@copibus/core";
import { freeLeg, parseSavedFree } from "./FreeCourse.tsx";

function must<T>(v: T | undefined, what: string): T {
  if (v === undefined) throw new Error(`${what} not found`);
  return v;
}

const data = (path: string) => JSON.parse(readFileSync(new URL(`../public/data/${path}`, import.meta.url), "utf8")) as unknown;
const packages = parseNetworkIndex(data("index.json")).lines.map((l) => parseLinePackage(data(l.file)));

describe("Rouler une autre course, on the shipped TEC timetable", () => {
  // Friday 18/12: the depot gave Thierry a 64 Aywaille Gare → Liège Guillemins in the afternoon.
  const ymd = "20261218";

  it("finds the 13:10 64 from Aywaille to the Guillemins by line, time and a place it passes", () => {
    const line64 = must(packages.find((p) => p.route.short_name === "64"), "line 64");
    const list = freeDepartures(packages, ymd, { fromSec: 13 * 3600, routeIds: [line64.route.id], query: "aywaille banneux guillemins" });
    const first = must(list[0], "64-18");
    expect(freeCourseName(first)).toBe("64-18");
    expect(first.departure).toBe(13 * 3600 + 10 * 60);
    expect(first.through).toContain("Banneux");
    expect(freeDestination(first)).toMatch(/^Liège, Gare des Guillemins/);
  });

  it("turns a departure into a drive course with every TEC stop and the route", () => {
    const [d] = freeDepartures(packages, ymd, { fromSec: 13 * 3600, query: "64-18" });
    if (!d) throw new Error("64-18 not found");
    const leg = freeLeg(d);
    expect(leg.course).toBe("64-18");
    expect(leg.stops).toBe(d.trip.times);
    expect(leg.stops.length).toBeGreaterThan(20);
    expect(leg.line.length).toBeGreaterThan(10);
    expect(leg.route?.shortName).toBe("64");
  });

  it("offers what the same bus does next in the TEC roster", () => {
    const d = must(freeDepartures(packages, ymd, { fromSec: 13 * 3600 }).find((x) => freeCourseName(x) === "64-18"), "64-18");
    expect(busFollowing(packages, ymd, d).map(freeCourseName)).toEqual(["64-15", "362-1141", "362-1142"]);
  });
});

describe("parseSavedFree", () => {
  it("picks up the day's free drive only", () => {
    expect(parseSavedFree(JSON.stringify({ ymd: "20261218", trips: ["t1"] }), "20261218")).toEqual({ ymd: "20261218", trips: ["t1"] });
    expect(parseSavedFree(JSON.stringify({ ymd: "20261217", trips: ["t1"] }), "20261218")).toBeNull();
    expect(parseSavedFree(JSON.stringify({ ymd: "20261218", trips: [] }), "20261218")).toBeNull();
    expect(parseSavedFree("{oops", "20261218")).toBeNull();
    expect(parseSavedFree(null, "20261218")).toBeNull();
  });
});
