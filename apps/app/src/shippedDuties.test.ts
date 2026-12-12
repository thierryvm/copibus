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
    const sunday = versions.filter((v) => v.service === "201" && v.days.includes(7));
    expect(sunday.map((v) => v.id)).toEqual(["201-NT7"]);
    const steps = sunday.flatMap((v) => v.entries).map((e) => [e.start, e.kind, e.vehicle, e.course ?? null]);
    expect(steps).toEqual([
      ["08:24", "other", null, null],
      ["08:34", "HLP", "505041", null],
      ["08:39", "COM", "505041", "64-2"],
      ["09:40", "COM", "505041", "65-1"],
      ["10:38", "COM", "505041", "65-6"],
      ["12:00", "COM", "505041", "64-5"],
      ["13:09", "COM", "505041", "64-8"],
      ["14:13", "COM", "505041", "65-7"],
      ["15:13", "HLP", "505041", null],
      ["15:33", "break", null, null],
      ["17:47", "other", null, null],
      ["17:57", "HLP", "505040", null],
      ["18:12", "COM", "505040", "65-16"],
      ["19:30", "COM", "505040", "64-15"],
      ["20:10", "HLP", "505040", null],
      ["20:20", "end", null, null],
    ]);
  });
});
