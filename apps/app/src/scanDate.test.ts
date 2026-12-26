import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseDutyFile, parseLinePackage, parseNetworkIndex, type DutyVersion, type ScanDay } from "@copibus/core";
import { dayCodeFor, guessScanDate } from "./scanDate.ts";

const data = (path: string) => JSON.parse(readFileSync(new URL(`../public/data/${path}`, import.meta.url), "utf8")) as unknown;
const index = parseNetworkIndex(data("index.json"));
const packages = index.lines.map((l) => parseLinePackage(data(l.file)));
const network = { services: packages.flatMap((p) => p.services), packages };
const versions = parseDutyFile(data("duties.json"));

/** The sheet as the Scanner reads it from the driver's captures. */
const asScan = (v: DutyVersion): ScanDay => ({
  service: v.service,
  checks: [],
  tasks: v.entries.map((e) => ({
    start: e.start,
    place: e.place,
    kind: e.kind === "break" ? "break" : e.kind === "end" ? "end" : "task",
    type: e.kind === "COM" || e.kind === "HLP" ? e.kind : null,
    line: null,
    durationMin: null,
    vehicle: null,
    course: e.course ?? null,
    obs: null,
    mask: null,
  })),
});
const codeOf = (v: DutyVersion, today: string) => dayCodeFor(network.services, guessScanDate(asScan(v), v.service, v.days, today, network), v.days);
const weekly = versions.filter((v) => v.dayCode !== "FE");

describe("the day type of a scanned sheet", () => {
  it("is a school holiday for a holiday sheet scanned on Monday 21/12/2026 (it said « jour scolaire »)", () => {
    const holiday = weekly.filter((v) => v.dayCode === "VA");
    expect(holiday.length).toBeGreaterThan(2);
    for (const v of holiday) expect([v.id, codeOf(v, "20261221")]).toEqual([v.id, "VA"]);
  });

  it("finds the right type for every known sheet, in the holidays as at school", () => {
    for (const today of ["20261221", "20261214", "20270106"])
      for (const v of weekly) expect([today, v.id, codeOf(v, today)]).toEqual([today, v.id, v.dayCode]);
  });

  it("falls back on the weekdays without a TEC calendar", () => {
    expect(dayCodeFor([], "20261221", [1, 2, 4, 5])).toBe("N3");
    expect(dayCodeFor([], "20261223", [3])).toBe("ME");
  });
});
