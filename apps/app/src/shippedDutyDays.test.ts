import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { connectionStopIndex, coursesRunAsSheet, findCourseTrip, findFilm, parseDutyFile, parseLinePackage, planDutyDay, versionDayMask, versionsForDepot } from "@copibus/core";
import shipped from "../public/data/duties.json";
import { REGION } from "./data";

/**
 * End-to-end day check on the shipped catalogue: for each day of a real school
 * week, every service must land on the version whose paper sheet covers that
 * day, and the mask shown to the driver must be the one printed on the sheet.
 */
const versions = versionsForDepot(parseDutyFile(shipped), "Banneux");
const linesDir = join(__dirname, "../public/data/lines");
const packages = readdirSync(linesDir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => parseLinePackage(JSON.parse(readFileSync(join(linesDir, f), "utf8"))));
const services = packages.flatMap((p) => p.services);

function planned(service: string, ymd: string): string | null {
  const plan = planDutyDay(versions, service, ymd, services, REGION, true, null, packages);
  return "version" in plan ? plan.version.id : null;
}

describe("shipped versions land on the right day", () => {
  // Week of 14 to 20 December 2026: school days, then the weekend.
  const week: Array<[string, Record<string, string | null>]> = [
    ["20261214", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "206": "206-NSD", "207": "207-NSA" }],
    ["20261215", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "206": "206-NSD", "207": "207-NSA" }],
    ["20261216", { "201": "201-NS3", "202": null, "203": "203-NS3", "204": null, "205": "205-NS3", "206": null, "207": null }],
    ["20261217", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "206": "206-NSD", "207": "207-NSA" }],
    ["20261218", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "206": null, "207": "207-NSA" }],
    ["20261219", { "201": "201-NT6", "202": "202-NT6", "203": null, "204": null, "205": null, "206": null, "207": null }],
    ["20261220", { "201": "201-NT7", "202": null, "203": null, "204": null, "205": null, "206": null, "207": null }],
    // Christmas holidays (TEC VA timetable): only the 201, 202 and 203 holiday sheets are known, the school sheets must not apply.
    ["20261221", { "201": "201-NV0", "202": "202-NV0", "203": "203-NV0", "204": null, "205": null, "206": null, "207": null }],
    ["20261222", { "201": "201-NV0", "202": "202-NV0", "203": "203-NV0", "204": null, "205": null, "206": null, "207": null }],
    ["20261223", { "201": "201-NV0", "202": "202-NV0", "203": "203-NV0", "204": null, "205": null, "206": null, "207": null }],
    // 24, 26 and 31 December run a TEC special timetable; the holiday and Saturday sheets hold because
    // every one of their courses runs there at the same minute (Thierry's choice, 15/12).
    ["20261224", { "201": "201-NV0", "202": "202-NV0", "203": "203-NV0", "204": null, "205": null, "206": null, "207": null }],
    ["20261226", { "201": "201-NT6", "202": "202-NT6", "203": null, "204": null, "205": null, "206": null, "207": null }],
    ["20261231", { "201": "201-NV0", "202": "202-NV0", "203": "203-NV0", "204": null, "205": null, "206": null, "207": null }],
    // Christmas day: the TEC "jour férié" timetable, so the 201 holiday sheet (mask 8).
    ["20261225", { "201": "201-NT7-FE", "202": null, "203": null, "204": null, "205": null, "206": null, "207": null }],
    // Sunday inside the holidays: the Sunday sheet, never a holiday one.
    ["20261227", { "201": "201-NT7", "202": null, "203": null, "204": null, "205": null, "206": null, "207": null }],
    // New Year's day: the TEC feed of 14 December files it as a holiday (the feed of 11 December called it a Sunday).
    ["20270101", { "201": "201-NT7-FE", "202": null, "203": null, "204": null, "205": null, "206": null, "207": null }],
    ["20270102", { "201": "201-NT6", "202": "202-NT6", "203": null, "204": null, "205": null, "206": null, "207": null }],
    // Back to school.
    ["20270104", { "201": "201-NSA", "202": "202-NSA", "203": "203-NSA", "204": "204-NSA", "205": "205-NSA", "206": "206-NSD", "207": "207-NSA" }],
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
      "206-NSD": "12*4*",
      "201-NT7": "******7",
      "201-NV0": "12345",
      "202-NV0": "12345",
      "203-NV0": "12345",
    });
  });
});

describe("every course of the shipped versions is in the TEC timetable", () => {
  // One date per day type of the school week above.
  const dates: Array<[string, string[]]> = [
    ["20261217", ["201-NSA", "202-NSA", "203-NSA", "204-NSA", "205-NSA", "206-NSD", "207-NSA"]],
    ["20261216", ["201-NS3", "203-NS3", "205-NS3"]],
    ["20261219", ["201-NT6", "202-NT6"]],
    ["20261220", ["201-NT7"]],
    ["20261222", ["201-NV0", "202-NV0", "203-NV0"]],
  ];
  for (const [ymd, ids] of dates) {
    it(`finds each course at its sheet time on ${ymd}`, () => {
      const missing: string[] = [];
      for (const id of ids) {
        const version = versions.find((v) => v.id === id);
        if (!version) throw new Error(`no version ${id}`);
        for (const e of version.entries) {
          if (e.kind !== "COM" || e.course === undefined) continue;
          const sheet = Number(e.start.slice(0, 2)) * 3600 + Number(e.start.slice(3, 5)) * 60;
          // Same lookup as the app: line number → route_id, never the bare number.
          const match = findCourseTrip(packages, e.course, ymd, sheet);
          const first = match.status === "found" ? match.trip.times[0]?.departure : undefined;
          if (first !== sheet) missing.push(`${id} ${e.course} ${e.start}`);
        }
      }
      expect(missing).toEqual([]);
    });
  }
});

describe("films of the shipped versions", () => {
  it("only names films of the depot list, on a course of the film's own line", () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const v of versions) {
      for (const e of v.entries) {
        if (e.film === undefined) continue;
        seen += 1;
        const film = findFilm(e.film);
        const line = e.course?.split("-")[0];
        if (!film || e.kind !== "COM" || film.line !== line) wrong.push(`${v.id} ${e.course ?? e.start} ${e.film}`);
      }
    }
    expect(wrong).toEqual([]);
    // The films read on the sheets are really shipped (201, 202, 204, 205, 207).
    expect(seen).toBeGreaterThanOrEqual(40);
  });
});

describe("connections of the shipped versions", () => {
  // One date each version runs on, in the school week of 14-20/12.
  const dateOf: Record<string, string> = { NSA: "20261217", NSD: "20261217", NS3: "20261216", NT6: "20261219", NT7: "20261220", NV0: "20261222" };
  it("puts each connection on a stop the course really serves at that minute", () => {
    const lost: string[] = [];
    let seen = 0;
    for (const v of versions) {
      const ymd = dateOf[v.id.split("-")[1] ?? ""];
      for (const e of v.entries) {
        for (const c of e.connections ?? []) {
          seen += 1;
          const match = ymd && e.course ? findCourseTrip(packages, e.course, ymd) : null;
          if (match?.status !== "found" || connectionStopIndex(match.trip.times, c) === null) lost.push(`${v.id} ${e.course} ${c.at} ${c.stop}`);
        }
      }
    }
    expect(lost).toEqual([]);
    expect(seen).toBeGreaterThanOrEqual(8);
  });
});

describe("special days", () => {
  it("say so on the plan, and only with the timetables at hand", () => {
    const plan = planDutyDay(versions, "201", "20261224", services, REGION, true, null, packages);
    expect(plan.status === "ready" && plan.specialDay).toBe(true);
    expect(planDutyDay(versions, "201", "20261224", services, REGION, true, null).status).toBe("unselected");
  });

  it("refuse the sheet when one course leaves at another minute", () => {
    const v = versions.find((x) => x.id === "201-NV0");
    if (!v) throw new Error("201-NV0 missing");
    expect(coursesRunAsSheet(v, packages, "20261224")).toBe(true);
    const i = v.entries.findIndex((e) => e.kind === "COM" && e.course);
    const shifted = { ...v, entries: v.entries.map((e, j) => (j === i ? { ...e, start: e.start.replace(/\d$/, (d) => String((Number(d) + 1) % 10)) } : e)) };
    expect(coursesRunAsSheet(shifted, packages, "20261224")).toBe(false);
  });
});
