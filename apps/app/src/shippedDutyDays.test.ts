import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findFilm, parseDutyFile, parseLinePackage, planDutyDay, versionDayMask, versionsForDepot } from "@copibus/core";
import shipped from "../public/data/duties.json";
import { REGION } from "./data";

/**
 * End-to-end day check on the shipped catalogue: for each day of a real school
 * week, every service must land on the version whose paper sheet covers that
 * day, and the mask shown to the driver must be the one printed on the sheet.
 */
const versions = versionsForDepot(parseDutyFile(shipped), "Banneux");
const linesDir = join(__dirname, "../public/data/lines");
const services = readdirSync(linesDir)
  .filter((f) => f.endsWith(".json"))
  .flatMap((f) => parseLinePackage(JSON.parse(readFileSync(join(linesDir, f), "utf8"))).services);

function planned(service: string, ymd: string): string | null {
  const plan = planDutyDay(versions, service, ymd, services, REGION, true, null);
  return "version" in plan ? plan.version.id : null;
}

describe("shipped versions land on the right day", () => {
  // Week of 14 to 20 December 2026: school days, then the weekend.
  const week: Array<[string, Record<string, string | null>]> = [
    ["20261214", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "207": "207-NSA" }],
    ["20261215", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "207": "207-NSA" }],
    ["20261216", { "201": "201-NS3", "202": null, "203": "203-NS3", "204": null, "205": "205-NS3", "207": null }],
    ["20261217", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "207": "207-NSA" }],
    ["20261218", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "207": "207-NSA" }],
    ["20261219", { "201": "201-NT6", "202": "202-NT6", "203": null, "204": null, "205": null, "207": null }],
    ["20261220", { "201": "201-NT7", "202": null, "203": null, "204": null, "205": null, "207": null }],
  ];
  for (const [ymd, expected] of week) {
    it(`picks the sheet of each service on ${ymd}`, () => {
      const got = Object.fromEntries(Object.keys(expected).map((s) => [s, planned(s, ymd)]));
      expect(got).toEqual(expected);
    });
  }

  it("shows the mask of each sheet, in the app's short form (trailing stars dropped)", () => {
    const masks = Object.fromEntries(versions.map((v) => [v.id, versionDayMask(v)]));
    expect(masks).toMatchObject({
      "201-NT6": "*****6",
      "202-NT6": "*****6",
      "204-NSA": "12*45",
      "205-NSA": "12*45",
      "205-NS3": "**3**",
      "201-NT7": "******7",
    });
  });
});

describe("films of the shipped versions", () => {
  it("only names films of the depot list, on a course of the film's own line", () => {
    const wrong: string[] = [];
    for (const v of versions) {
      for (const e of v.entries) {
        if (e.film === undefined) continue;
        const film = findFilm(e.film);
        const line = e.course?.split("-")[0];
        if (!film || e.kind !== "COM" || film.line !== line) wrong.push(`${v.id} ${e.course ?? e.start} ${e.film}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
