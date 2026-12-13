import { describe, expect, it } from "vitest";
import { parseDutyFile } from "@copibus/core";
import shipped from "../public/data/duties.json";

/**
 * Guards on the duty file the app ships publicly (see REVIEW.md).
 * They read the real file, so a careless data edit fails the build.
 */
const versions = parseDutyFile(shipped);

describe("shipped duties.json", () => {
  it("parses", () => {
    expect(versions.length).toBeGreaterThan(0);
  });

  it("holds generic versions only, never a dated personal planning", () => {
    const dated = versions.filter((v) => v.date !== undefined || v.validFrom !== undefined || v.validTo !== undefined);
    expect(dated.map((v) => v.id)).toEqual([]);
  });

  it("has unique version ids", () => {
    const ids = versions.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps the Sunday 201 as on the paper sheet", () => {
    const sunday = versions.filter((v) => v.service === "201" && v.days.includes(7) && v.dayCode !== "FE");
    // Identity, day mask and day code together: a change to any of them must fail.
    expect(sunday.map((v) => [v.id, v.dayCode, v.days])).toEqual([["201-NT7", "DI", [7]]]);
    const steps = sunday
      .flatMap((v) => v.entries)
      .map((e) => [e.start, e.kind, e.place, e.vehicle, e.course ?? null]);
    expect(steps).toEqual([
      ["08:24", "other", "Banneux Dépôt", null, null],
      ["08:34", "HLP", "Banneux Dépôt", "505041", null],
      ["08:39", "COM", "Banneux Eglise", "505041", "64-2"],
      ["09:40", "COM", "Guillemins Quai D", "505041", "65-1"],
      ["10:38", "COM", "Remouchamps Gare", "505041", "65-6"],
      ["12:00", "COM", "Guillemins Quai D", "505041", "64-5"],
      ["13:09", "COM", "Banneux Eglise", "505041", "64-8"],
      ["14:13", "COM", "Guillemins Quai D", "505041", "65-7"],
      ["15:13", "HLP", "Remouchamps Gare", "505041", null],
      ["15:33", "break", "Banneux Dépôt", null, null],
      ["17:47", "other", "Banneux Dépôt", null, null],
      ["17:57", "HLP", "Banneux Dépôt", "505040", null],
      ["18:12", "COM", "Remouchamps Gare", "505040", "65-16"],
      ["19:30", "COM", "Guillemins Quai D", "505040", "64-15"],
      ["20:10", "HLP", "Banneux Eglise", "505040", null],
      ["20:20", "end", "Banneux Dépôt", null, null],
    ]);
  });

  it("runs the same 201 on public holidays (sheet mask ******78, TEC FE timetable)", () => {
    const sunday = versions.find((v) => v.id === "201-NT7");
    const holiday = versions.find((v) => v.id === "201-NT7-FE");
    expect([holiday?.service, holiday?.dayCode, holiday?.days]).toEqual(["201", "FE", [1, 2, 3, 4, 5, 6, 7]]);
    // Every field of every step, notes and lines included: holiday and Sunday never drift apart.
    expect(holiday?.entries).toEqual(sunday?.entries);
  });
});
