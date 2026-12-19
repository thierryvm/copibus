import { describe, expect, it } from "vitest";
import { parseDutyFile, versionsForDepot } from "@copibus/core";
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
    const sunday = versions.filter((v) => v.service === "201" && v.days.includes(7) && v.dayCode !== "FE" && v.depot === undefined);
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

  it("keeps the Saturday 201 as on the paper sheet (mask *****6**, TEC SA timetable)", () => {
    const saturday = versions.filter((v) => v.service === "201" && v.dayCode === "SA");
    expect(saturday.map((v) => [v.id, v.days, v.depot])).toEqual([["201-NT6", [6], undefined]]);
    const steps = saturday
      .flatMap((v) => v.entries)
      .map((e) => [e.start, e.kind, e.place, e.vehicle, e.course ?? null]);
    expect(steps).toEqual([
      ["06:31", "other", "Banneux Dépôt", null, null],
      ["06:41", "HLP", "Banneux Dépôt", "505047", null],
      ["06:46", "COM", "Banneux Eglise", "505047", "64-2"],
      ["07:50", "COM", "Guillemins Quai D", "505047", "64-1"],
      ["10:16", "COM", "Aywaille Gare SNCB", "505046", "64-6"],
      ["11:50", "COM", "Guillemins Quai D", "505046", "64-5"],
      ["13:22", "COM", "Aywaille Gare SNCB", "505046", "64-10"],
      ["15:00", "COM", "Guillemins Quai D", "505046", "64-9"],
      ["16:27", "COM", "Banneux Eglise", "505046", "64-14"],
      ["17:40", "COM", "Guillemins Quai D", "505046", "64-13"],
      ["18:21", "HLP", "Banneux Eglise", "505046", null],
      ["18:27", "end", "Banneux Dépôt", null, null],
    ]);
  });

  it("keeps the Saturday 202 as on the paper sheet, with its two connections", () => {
    const saturday = versions.filter((v) => v.service === "202" && v.dayCode === "SA");
    expect(saturday.map((v) => [v.id, v.days])).toEqual([["202-NT6", [6]]]);
    const entries = saturday.flatMap((v) => v.entries);
    expect(entries.map((e) => [e.start, e.kind, e.vehicle, e.course ?? null])).toEqual([
      ["08:26", "other", null, null],
      ["08:36", "HLP", "505046", null],
      ["08:51", "COM", "505046", "265-219"],
      ["09:18", "COM", "505046", "265-222"],
      ["09:47", "HLP", "505046", null],
      ["10:07", "break", null, null],
      ["11:55", "other", null, null],
      ["12:05", "HLP", "505047", null],
      ["12:06", "COM", "505047", "64-8"],
      ["13:20", "COM", "505047", "64-7"],
      ["15:07", "COM", "505047", "64-12"],
      ["16:20", "COM", "505047", "65-29"],
      ["17:35", "COM", "505047", "65-40"],
      ["19:00", "COM", "505047", "64-15"],
      ["19:40", "HLP", "505047", null],
      ["19:51", "end", null, null],
    ]);
    // Films handwritten on the sheet (13/12): 622 Chevron, then 625 Aywaille Gare.
    expect(entries.filter((e) => e.film).map((e) => [e.course, e.film])).toEqual([
      ["265-219", "622"],
      ["265-222", "625"],
      ["64-8", "401"],
      ["64-7", "402"],
      ["65-29", "511"],
    ]);
    // The sheet's connections travel with the course Ève announces.
    expect(entries.find((e) => e.course === "265-222")?.connections).toEqual([
      { at: "09:47", stop: "Aywaille gare", line: "65", trip: "10", time: "10:06", toward: "Liège" },
    ]);
    expect(entries.find((e) => e.course === "65-29")?.connections).toEqual([
      { at: "17:06", stop: "Aywaille gare", line: "265", trip: "227", time: "17:15", toward: "Verleumont" },
    ]);
  });

  it("keeps the holiday 201 as on the paper sheet (mask 12345***, school holidays)", () => {
    const v = versions.filter((x) => x.service === "201" && x.dayCode === "VA");
    expect(v.map((x) => [x.id, x.days, x.workTime, x.dutyTime])).toEqual([["201-NV0", [1, 2, 3, 4, 5], "07:03", "07:42"]]);
    const entries = v.flatMap((x) => x.entries);
    expect(entries.filter((e) => e.kind === "COM").map((e) => [e.start, e.course, e.film])).toEqual([
      ["06:00", "65-6", "521"],
      ["07:12", "64-1", "403"],
      ["12:08", "64-8", "401"],
      ["13:20", "64-9", "402"],
      ["16:02", "65-48", "501"],
      ["17:18", "65-41", "506"],
      ["18:32", "64-18", "402"],
    ]);
    expect(entries.filter((e) => e.kind !== "COM" && e.kind !== "HLP").map((e) => [e.start, e.kind])).toEqual([
      ["05:40", "other"],
      ["07:50", "break"],
      ["11:57", "other"],
      ["14:08", "break"],
      ["15:36", "other"],
      ["18:57", "end"],
    ]);
    expect(entries.find((e) => e.course === "65-6")?.connections).toEqual([
      { at: "06:27", stop: "Beaufays Route de Ninane", line: "65", trip: "8", time: "06:29", from: "Remouchamps" },
    ]);
  });

  it("keeps the holiday 202 as on the paper sheet (mask 12345***, school holidays)", () => {
    const v = versions.filter((x) => x.service === "202" && x.dayCode === "VA");
    expect(v.map((x) => [x.id, x.days, x.workTime, x.dutyTime])).toEqual([["202-NV0", [1, 2, 3, 4, 5], "08:38", "09:41"]]);
    const entries = v.flatMap((x) => x.entries);
    expect(entries.filter((e) => e.kind === "COM").map((e) => [e.start, e.course, e.film, e.via ?? null])).toEqual([
      ["06:34", "64-2", "401", null],
      ["07:45", "64-3", "407", "Banneux"],
      ["12:56", "64-10", "408", "Banneux"],
      ["15:00", "64-11", "407", "Banneux"],
      ["16:31", "64-14", "408", "Banneux"],
      ["18:09", "64-15", "407", "Banneux"],
    ]);
    expect(entries.filter((e) => e.kind !== "COM" && e.kind !== "HLP").map((e) => [e.start, e.kind])).toEqual([
      ["06:23", "other"],
      ["09:11", "break"],
      ["12:30", "other"],
      ["19:35", "end"],
    ]);
  });

  it("keeps the holiday 203 as on the paper sheet (mask 12345***, one piece, last service of the depot, ends 19:55 as in Mon planning)", () => {
    const v = versions.filter((x) => x.service === "203" && x.dayCode === "VA");
    expect(v.map((x) => [x.id, x.days, x.workTime, x.dutyTime])).toEqual([["203-NV0", [1, 2, 3, 4, 5], "06:35", "07:28"]]);
    const entries = v.flatMap((x) => x.entries);
    expect(entries.filter((e) => e.kind === "COM").map((e) => [e.start, e.course, e.film])).toEqual([
      ["12:50", "65-23", "510"],
      ["13:43", "65-40", "501"],
      ["14:20", "65-27", "510"],
      ["15:02", "65-46", "501"],
      ["15:39", "65-33", "505"],
      ["17:13", "64-16", "408"],
      ["19:09", "64-17", "402"],
    ]);
    expect(entries.at(0)?.start).toBe("12:10");
    // Mon planning ends it at 19:55 at the Banneux depot (sheet: 20:00); the planning hours win.
    expect(entries.at(-1)?.start).toBe("19:55");
    expect(entries.some((e) => e.kind === "break")).toBe(false);
  });

  it("keeps the 206 of Monday, Tuesday and Thursday as on the paper sheet (mask 12*4****)", () => {
    const v = versions.filter((x) => x.service === "206");
    expect(v.map((x) => [x.id, x.dayCode, x.days])).toEqual([["206-NSD", "N3", [1, 2, 4]]]);
    const entries = v.flatMap((x) => x.entries);
    expect(entries.map((e) => [e.start, e.kind, e.vehicle, e.course ?? null])).toEqual([
      ["07:11", "other", null, null],
      ["07:21", "HLP", "505053", null],
      ["07:22", "COM", "505053", "64-6"],
      ["08:01", "HLP", "505053", null],
      ["08:31", "break", null, null],
      ["14:53", "other", null, null],
      ["15:03", "HLP", "505053", null],
      ["15:18", "COM", "505053", "389-3"],
      ["16:15", "HLP", "505053", null],
      ["16:39", "COM", "505053", "64-19"],
      ["17:18", "HLP", "505053", null],
      ["17:24", "end", null, null],
    ]);
    expect(entries.find((e) => e.course === "64-19")?.connections).toEqual([
      { at: "17:00", stop: "Beaufays Air Pur", line: "65", trip: "59", toward: "Aywaille" },
    ]);
  });

  it("keeps the school-day 204 as on the paper sheet (mask 12*45***)", () => {
    const v = versions.filter((x) => x.service === "204");
    expect(v.map((x) => [x.id, x.dayCode, x.days])).toEqual([["204-NSA", "N3", [1, 2, 4, 5]]]);
    const entries = v.flatMap((x) => x.entries);
    expect(entries.map((e) => [e.start, e.kind, e.course ?? null])).toEqual([
      ["06:23", "other", null],
      ["06:33", "HLP", null],
      ["06:34", "COM", "64-2"],
      ["07:16", "HLP", null],
      ["07:45", "COM", "389-2"],
      ["08:37", "HLP", null],
      ["10:29", "COM", "64-12"],
      ["12:10", "COM", "64-7"],
      ["13:23", "HLP", null],
      ["13:43", "break", null],
      ["15:17", "other", null],
      ["15:27", "HLP", null],
      ["15:38", "COM", "362-106"],
      ["16:32", "COM", "64-22"],
      ["17:51", "HLP", null],
      ["18:26", "end", null],
    ]);
    expect(new Set(entries.flatMap((e) => (e.vehicle ? [e.vehicle] : [])))).toEqual(new Set(["505048"]));
  });

  it("keeps the school Wednesday 205 as on the paper sheet (mask **3*****)", () => {
    const v = versions.filter((x) => x.id === "205-NS3");
    expect(v.map((x) => [x.id, x.dayCode, x.days])).toEqual([["205-NS3", "ME", [3]]]);
    expect(v.flatMap((x) => x.entries).map((e) => [e.start, e.kind, e.vehicle, e.course ?? null])).toEqual([
      ["06:43", "other", null, null],
      ["06:53", "HLP", "505056", null],
      ["07:09", "COM", "505056", "362-101"],
      ["07:58", "HLP", "505056", null],
      ["08:26", "break", null, null],
      ["10:37", "other", null, null],
      ["10:47", "HLP", "505052", null],
      ["11:02", "COM", "505052", "65-34"],
      ["12:10", "COM", "505052", "64-7"],
      ["13:23", "HLP", "505052", null],
      ["13:44", "end", null, null],
    ]);
  });

  it("keeps the school-day 205 as on the paper sheet (mask 12*45***)", () => {
    const v = versions.filter((x) => x.service === "205" && x.dayCode === "N3");
    expect(v.map((x) => [x.id, x.days])).toEqual([["205-NSA", [1, 2, 4, 5]]]);
    const entries = v.flatMap((x) => x.entries);
    expect(entries.map((e) => [e.start, e.kind, e.course ?? null])).toEqual([
      ["06:43", "other", null],
      ["06:53", "HLP", null],
      ["07:09", "COM", "362-101"],
      ["07:58", "HLP", null],
      ["08:26", "break", null],
      ["15:17", "other", null],
      ["15:27", "HLP", null],
      ["15:38", "COM", "362-108"],
      ["16:10", "COM", "465-247"],
      ["16:40", "COM", "465-244"],
      ["17:32", "COM", "64-24"],
      ["18:50", "COM", "65-77"],
      ["19:43", "HLP", null],
      ["20:04", "end", null],
    ]);
    expect(new Set(entries.flatMap((e) => (e.vehicle ? [e.vehicle] : [])))).toEqual(new Set(["505045"]));
    // 465-247 ends at La Reid Institut provincial: film 641, as handwritten on the depot's copy (13/12).
    const lareid = entries.find((e) => e.course === "465-247");
    expect([lareid?.film, lareid?.via]).toEqual(["641", "La Reffe"]);
  });

  it("runs the same 201 on public holidays (sheet mask ******78, TEC FE timetable)", () => {
    const sunday = versions.find((v) => v.id === "201-NT7");
    const holiday = versions.find((v) => v.id === "201-NT7-FE");
    expect([holiday?.service, holiday?.dayCode, holiday?.days]).toEqual(["201", "FE", [1, 2, 3, 4, 5, 6, 7]]);
    // Every field of every step, notes and lines included: holiday and Sunday never drift apart.
    expect(holiday?.entries).toEqual(sunday?.entries);
  });

  it("keeps the Sprimont sheet of the 201 as printed, same courses as Banneux", () => {
    const steps = (id: string) =>
      versions.find((v) => v.id === id)?.entries.map((e) => [e.start, e.kind, e.place, e.vehicle, e.course ?? null]);
    const sprimont = versions.find((v) => v.id === "201-NT7-SPR");
    expect([sprimont?.service, sprimont?.dayCode, sprimont?.days, sprimont?.depot]).toEqual(["201", "DI", [7], "Sprimont"]);
    const own = steps("201-NT7-SPR") ?? [];
    expect([own[0], own[1], own.at(-1)]).toEqual([
      ["08:07", "other", "Sprimont Dépôt", null, null],
      ["08:17", "HLP", "Sprimont Dépôt", "505041", null],
      ["20:45", "end", "Sprimont Dépôt", null, null],
    ]);
    // Between leaving and coming home, the day is the Banneux one.
    expect(own.slice(2, -1)).toEqual((steps("201-NT7") ?? []).slice(2, -1));
    const holiday = versions.find((v) => v.id === "201-NT7-FE-SPR");
    expect([holiday?.service, holiday?.dayCode, holiday?.depot]).toEqual(["201", "FE", "Sprimont"]);
    expect(holiday?.entries).toEqual(sprimont?.entries);
  });

  it("gives each driver one Sunday 201: Banneux by default, Sprimont when chosen", () => {
    const sundayIds = (depot: "Banneux" | "Sprimont") =>
      versionsForDepot(versions, depot)
        .filter((v) => v.service === "201" && v.days.includes(7))
        .map((v) => v.id);
    expect(sundayIds("Banneux")).toEqual(["201-NT7", "201-NT7-FE"]);
    expect(sundayIds("Sprimont")).toEqual(["201-NT7-SPR", "201-NT7-FE-SPR"]);
  });
});
