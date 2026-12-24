import { describe, expect, it } from "vitest";
import { connectionStopIndex, findCourseTrip, parseDutyFile, parseLinePackage, parseNetworkIndex, parseServiceTime, partnerTrip, toServiceDate, type DayCode } from "@copibus/core";
import { readFileSync } from "node:fs";

const data = (file: string): unknown => JSON.parse(readFileSync(new URL(`../public/data/${file}`, import.meta.url), "utf8"));
const index = parseNetworkIndex(data("index.json"));
const packages = [...index.lines, ...(index.partners ?? [])].map((l) => parseLinePackage(data(l.file)));

/** A day of each kind in the shipped timetables, after the feed the partner lines come from began. */
const DAYS: Partial<Record<DayCode, string>> = { VA: "20261224", N3: "20270111", ME: "20270113", SA: "20270116" };

const cases = parseDutyFile(data("duties.json")).flatMap((v) =>
  v.entries.flatMap((e) => (e.connections ?? []).map((c) => ({ name: `${v.id} ${e.course ?? ""} · ${c.line}-${c.trip ?? "?"} ${c.stop}`, day: DAYS[v.dayCode] ?? "", e, c }))),
);

describe("every connection of the shipped sheets", () => {
  it("keeps the colleagues' lines apart from the depot's", () => {
    expect(index.partners?.map((l) => l.short_name)).toEqual(["165", "727"]);
    expect(index.lines.map((l) => l.short_name)).not.toContain("727");
    expect(toServiceDate(new Date(2026, 11, 24))).toBe(DAYS.VA);
  });

  it.each(cases.filter((x) => x.c.trip))("$name is one TEC trip, met at that stop at that time", ({ day, e, c }) => {
    const course = findCourseTrip(packages, e.course ?? "", day, parseServiceTime(e.start));
    if (course.status !== "found") throw new Error(`course ${course.status}`);
    const times = course.trip.times;
    const i = connectionStopIndex(times, c, times.map((t) => t.stop.name));
    const where = i === null ? undefined : times[i]?.stop;
    if (!where) throw new Error("no stop");
    const partner = partnerTrip(packages, c, day, where);
    if (!partner) throw new Error("no partner trip");
    const met = partner.stops[partner.at];
    if (!met) throw new Error("no meeting stop");
    // The sheet gives the other bus's arrival or its departure.
    const wanted = parseServiceTime(c.time ?? c.at);
    const gap = Math.min(Math.abs(met.arrival - wanted), Math.abs(met.departure - wanted));
    expect(gap / 60).toBeLessThanOrEqual(c.time ? 2 : 10);
  });
});
