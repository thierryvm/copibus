import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDutyFile, parseLinePackage, parseNetworkIndex, versionsForDepot } from "@copibus/core";
import { REGION } from "./data.ts";
import { knownVehicleCodes, normalizeVehicleCode, vehicleCourses, vehicleCoursesFrom, vehicleSentence } from "./vehicleCode.ts";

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
    expect(vehicleSentence("505048", afternoon[0])).toMatch(/^Véhicule 505048\. Attention, maintenant tu fais la course /);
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
