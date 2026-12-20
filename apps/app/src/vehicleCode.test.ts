import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { freeDepartures, parseDutyFile, parseLinePackage, parseNetworkIndex, tripsOn, versionsForDepot } from "@copibus/core";
import { REGION } from "./data.ts";
import { depotTripServices, knownVehicleCodes, nextVehicleDay, normalizeVehicleCode, vehicleCourses, vehicleCoursesFrom, vehicleSentence } from "./vehicleCode.ts";

const data = (path: string) => JSON.parse(readFileSync(new URL(`../public/data/${path}`, import.meta.url), "utf8")) as unknown;
const packages = parseNetworkIndex(data("index.json")).lines.map((l) => parseLinePackage(data(l.file)));
const network = { services: packages.flatMap((p) => p.services), packages };
const versions = versionsForDepot(parseDutyFile(data("duties.json")), "Banneux");

describe("vehicle code (PFE)", () => {
  it("reads the code as typed", () => {
    expect(normalizeVehicleCode(" 505 048 ")).toBe("505048");
    expect(knownVehicleCodes(versions)).toContain("505048");
  });

  it("finds the 204's courses for 505048 on a school Friday, in time order", () => {
    const all = vehicleCourses(versions, "505048", "20261218", network, REGION, true);
    expect(all.length).toBeGreaterThan(0);
    expect(new Set(all.map((c) => c.service))).toEqual(new Set(["204"]));
    expect(all.map((c) => c.departure)).toEqual([...all.map((c) => c.departure)].sort((a, b) => a - b));
  });

  it("starts from the course under way, and says what comes next", () => {
    const all = vehicleCourses(versions, "505048", "20261218", network, REGION, true);
    const afternoon = vehicleCoursesFrom(all, 15 * 3600);
    expect(afternoon.length).toBeGreaterThan(0);
    expect(afternoon.every((c) => c.arrival >= 15 * 3600)).toBe(true);
    expect(vehicleSentence("505048", afternoon[0])).toMatch(/^Véhicule 505048, service 204\. Attention, maintenant tu fais la course /);
    expect(vehicleSentence("505048", undefined)).toMatch(/plus de course/);
  });

  it("follows a code across the services that share it the same day", () => {
    const all = vehicleCourses(versions, "505049", "20261218", network, REGION, true);
    expect(new Set(all.map((c) => c.service)).size).toBeGreaterThan(1);
  });

  it("gives nothing for a code the depot's sheets do not have", () => {
    expect(vehicleCourses(versions, "999999", "20261218", network, REGION, true)).toEqual([]);
  });
});

describe("courses of the depot's binders", () => {
  it("names the service that drives each course of the day", () => {
    const map = depotTripServices(versions, "20261218", network, REGION, true);
    const line64 = packages.find((p) => p.route.short_name === "64");
    const trip = line64 ? tripsOn(line64, "20261218").find((t) => t.shortName === "18") : undefined;
    expect(trip && map.get(trip.id)).toEqual(["203"]);
  });

  it("finds the next day a code runs, to watch it in simulation", () => {
    const next = nextVehicleDay(versions, "505048", "20261220", network, REGION, () => true, 60);
    expect(next).not.toBeNull();
    expect(next && next.ymd > "20261220").toBe(true);
    expect(next?.courses.every((c) => c.service === "204")).toBe(true);
  });
});

describe("every course of the binders is offered on the course screen", () => {
  // Thierry (20/12): what the screen lists must match the scanned sheets, on every line, morning included.
  for (const ymd of ["20261216", "20261218", "20261219", "20261220", "20261221"]) {
    it(`lists every depot course of ${ymd}, whole day`, () => {
      const map = depotTripServices(versions, ymd, network, REGION, true);
      const listed = new Set(freeDepartures(packages, ymd).map((d) => d.trip.id));
      const missing = [...map.keys()].filter((id) => !listed.has(id));
      expect(missing).toEqual([]);
    });
  }
});
