import { describe, expect, it } from "vitest";
import {
  dayCodeOn,
  parseTecServiceId,
  firstDutyDate,
  plannedService,
  selectDutyVersion,
  serviceVersionsOn,
  vehicleChanges,
  versionFitsDay,
  timetableDateFor,
  planDutyDay,
  versionsForDepot,
  type DutyEntry,
  type DutyVersion,
} from "./duty.ts";
import type { Service } from "./network.ts";

/** Service ids shaped like the TEC feed of 24 November 2026 (Liège-Verviers, Banneux lines). */
const svc = (id: string, days: string | null, add: string[] = [], remove: string[] = []): Service => ({
  id,
  days,
  start: days ? "20261124" : null,
  end: days ? "20270209" : null,
  add,
  remove,
});

const SCHOOL = svc("gc:tec:L_PA_2026-26_LG_N3-Sem-N-3-12", "1101100", [], ["20261221", "20261222", "20261224", "20261225", "20261228", "20261229", "20261231", "20270101"]);
const SCHOOL_BASE = svc("gc:tec:L_PA_2026-26_LG_N3-Sem-N-3", "1101100", [], ["20261221", "20261222", "20261224", "20261225", "20261228", "20261229", "20261231", "20270101"]);
const WEDNESDAY = svc("gc:tec:L_PA_2026-26_LG_ME-Mercredi-12", "0010000", [], ["20261223", "20261230"]);
const HOLIDAY = svc("gc:tec:L_PA_2026-26_LG_VA-Sem-Vac", null, ["20261221", "20261222", "20261223", "20261228", "20261229", "20261230"]);
const SPECIAL = svc("gc:tec:L_PA_2026-26_SP_VA-Sem-Vac", null, ["20261224", "20261231"]);
const SATURDAY = svc("gc:tec:L_PA_2026-26_LG_SA-Samedi", "0000010");
const SUNDAY = svc("gc:tec:L_PA_2026-26_LG_DI-Dimanche", "0000001", ["20270101"]);
const PUBLIC_HOLIDAY = svc("gc:tec:L_PA_2026-26_LG_FE-Dimanche", null, ["20261225"]);
const FEED = [SCHOOL, SCHOOL_BASE, WEDNESDAY, HOLIDAY, SPECIAL, SATURDAY, SUNDAY, PUBLIC_HOLIDAY];

describe("parseTecServiceId", () => {
  it("reads the day code and the sub-network, ignoring the month variant", () => {
    expect(parseTecServiceId(SCHOOL.id)).toEqual({ region: "L", network: "LG", code: "N3" });
    expect(parseTecServiceId(SPECIAL.id)).toEqual({ region: "L", network: "SP", code: "VA" });
    expect(parseTecServiceId(PUBLIC_HOLIDAY.id)).toEqual({ region: "L", network: "LG", code: "FE" });
  });

  it("returns null for an id that does not follow the convention", () => {
    expect(parseTecServiceId("weekday")).toBeNull();
    expect(parseTecServiceId("gc:tec:L_PA_2026-26_LG_Semaine")).toBeNull();
  });
});

describe("dayCodeOn", () => {
  it("gives the school weekday code on a normal Tuesday", () => {
    expect(dayCodeOn(FEED, "20261208", "L")).toEqual({ status: "known", code: "N3", special: false });
  });

  it("gives Wednesday its own code in school weeks", () => {
    expect(dayCodeOn(FEED, "20261209", "L")).toEqual({ status: "known", code: "ME", special: false });
  });

  it("gives the holiday code on every weekday of the Christmas holidays, Wednesday included", () => {
    expect(dayCodeOn(FEED, "20261222", "L")).toEqual({ status: "known", code: "VA", special: false });
    expect(dayCodeOn(FEED, "20261223", "L")).toEqual({ status: "known", code: "VA", special: false });
  });

  it("flags 24 and 31 December, which only run the special sub-network", () => {
    expect(dayCodeOn(FEED, "20261224", "L")).toEqual({ status: "known", code: "VA", special: true });
    expect(dayCodeOn(FEED, "20261231", "L")).toEqual({ status: "known", code: "VA", special: true });
  });

  it("keeps Christmas Day as a public holiday, distinct from an ordinary Sunday", () => {
    expect(dayCodeOn(FEED, "20261225", "L")).toEqual({ status: "known", code: "FE", special: false });
  });

  it("gives Saturday and Sunday their codes", () => {
    expect(dayCodeOn(FEED, "20261212", "L")).toEqual({ status: "known", code: "SA", special: false });
    expect(dayCodeOn(FEED, "20270101", "L")).toEqual({ status: "known", code: "DI", special: false });
  });

  it("is unknown outside the published timetable", () => {
    expect(dayCodeOn(FEED, "20270301", "L")).toEqual({ status: "unknown", reason: "no-service" });
  });

  it("is unknown when the active services disagree, instead of picking one", () => {
    const clash = svc("gc:tec:L_PA_2026-26_LG_VA-Sem-Vac-9", "0100000");
    expect(dayCodeOn([...FEED, clash], "20261208", "L")).toEqual({ status: "unknown", reason: "conflict" });
  });

  it("is unknown when an active service of the region has an unrecognised name", () => {
    const odd = svc("gc:tec:L_PA_2026-26_LG_Semaine", "0100000");
    expect(dayCodeOn([...FEED, odd], "20261208", "L")).toEqual({ status: "unknown", reason: "unrecognised" });
  });

  it("ignores services of another TEC region", () => {
    const charleroi = svc("gc:tec:C_PA_2026-26_CH_VA-Sem-Cong", "0100000");
    expect(dayCodeOn([...FEED, charleroi], "20261208", "L")).toEqual({ status: "known", code: "N3", special: false });
  });

  it("rejects an invalid date", () => {
    expect(() => dayCodeOn(FEED, "20261332", "L")).toThrow(RangeError);
  });
});

const entry = (start: string, kind: DutyEntry["kind"], vehicle: string | null = null): DutyEntry => ({
  start,
  kind,
  place: "Dépôt",
  vehicle,
});

/** Service 203 in two versions, as on a real sheet: Mon/Tue/Thu/Fri in school weeks, and Wednesday. */
const V203_WEEK: DutyVersion = {
  id: "203-week",
  service: "203",
  days: [1, 2, 4, 5],
  dayCode: "N3",
  entries: [entry("05:15", "HLP", "900001"), entry("17:57", "end")],
};
const V203_WED: DutyVersion = {
  id: "203-wed",
  service: "203",
  days: [3],
  dayCode: "ME",
  entries: [entry("05:40", "HLP", "900002"), entry("18:07", "end")],
};
const V207_WEEK: DutyVersion = { ...V203_WEEK, id: "207-week", service: "207" };
const VERSIONS = [V203_WEEK, V203_WED, V207_WEEK];

describe("selectDutyVersion", () => {
  it("picks the weekday version on a school Tuesday", () => {
    const r = selectDutyVersion(VERSIONS, "203", "20261208", dayCodeOn(FEED, "20261208", "L"));
    expect(r).toEqual({ status: "found", version: V203_WEEK });
  });

  it("picks the Wednesday version on a school Wednesday, never the Tuesday one", () => {
    const r = selectDutyVersion(VERSIONS, "203", "20261209", dayCodeOn(FEED, "20261209", "L"));
    expect(r).toEqual({ status: "found", version: V203_WED });
  });

  it("finds nothing on a holiday Tuesday when only school versions are known", () => {
    const r = selectDutyVersion(VERSIONS, "203", "20261222", dayCodeOn(FEED, "20261222", "L"));
    expect(r).toEqual({ status: "no-version", reason: "no-match", dayCode: "VA" });
  });

  it("finds nothing on a Saturday when no version runs that day", () => {
    const r = selectDutyVersion(VERSIONS, "203", "20261212", dayCodeOn(FEED, "20261212", "L"));
    expect(r).toEqual({ status: "no-version", reason: "no-match", dayCode: "SA" });
  });

  it("finds nothing for an unknown service number", () => {
    const r = selectDutyVersion(VERSIONS, "999", "20261208", dayCodeOn(FEED, "20261208", "L"));
    expect(r).toEqual({ status: "no-version", reason: "unknown-service", dayCode: "N3" });
  });

  it("refuses to choose when the day code is unknown", () => {
    const r = selectDutyVersion(VERSIONS, "203", "20270301", dayCodeOn(FEED, "20270301", "L"));
    expect(r).toEqual({ status: "day-unknown", reason: "no-service" });
  });

  it("does not reuse a holiday version on 24 December, which runs a special timetable", () => {
    const holiday: DutyVersion = { ...V203_WEEK, id: "203-vac", days: [1, 2, 3, 4, 5], dayCode: "VA" };
    const r = selectDutyVersion([holiday], "203", "20261224", dayCodeOn(FEED, "20261224", "L"));
    expect(r).toEqual({ status: "no-version", reason: "special-day", dayCode: "VA" });
  });

  it("uses a version read for that exact date, even on a special day", () => {
    const xmasEve: DutyVersion = { ...V203_WEEK, id: "203-2412", days: [4], dayCode: "VA", date: "20261224" };
    const r = selectDutyVersion([xmasEve], "203", "20261224", dayCodeOn(FEED, "20261224", "L"));
    expect(r).toEqual({ status: "found", version: xmasEve });
  });

  it("does not use a version read for another exact date", () => {
    const xmasEve: DutyVersion = { ...V203_WEEK, id: "203-2412", days: [4], dayCode: "VA", date: "20261224" };
    const r = selectDutyVersion([xmasEve], "203", "20261231", dayCodeOn(FEED, "20261231", "L"));
    expect(r).toEqual({ status: "no-version", reason: "special-day", dayCode: "VA" });
  });

  it("does not use a Sunday version on Christmas Day", () => {
    const sunday: DutyVersion = { ...V203_WEEK, id: "203-di", days: [5, 7], dayCode: "DI" };
    const r = selectDutyVersion([sunday], "203", "20261225", dayCodeOn(FEED, "20261225", "L"));
    expect(r).toEqual({ status: "no-version", reason: "no-match", dayCode: "FE" });
  });

  it("reports two matching versions instead of picking one", () => {
    const twin: DutyVersion = { ...V203_WEEK, id: "203-week-bis" };
    const r = selectDutyVersion([V203_WEEK, twin], "203", "20261208", dayCodeOn(FEED, "20261208", "L"));
    expect(r).toEqual({ status: "ambiguous", candidates: [V203_WEEK, twin] });
  });

  it("does not match a version whose day mask leaves out the weekday", () => {
    const monOnly: DutyVersion = { ...V203_WEEK, days: [1] };
    const r = selectDutyVersion([monOnly], "203", "20261208", dayCodeOn(FEED, "20261208", "L"));
    expect(r).toEqual({ status: "no-version", reason: "no-match", dayCode: "N3" });
  });
});

describe("vehicleChanges", () => {
  it("flags the first bus and each later change of bus, ignoring cards without a vehicle", () => {
    const entries: DutyEntry[] = [
      entry("05:15", "HLP", "900001"),
      entry("05:45", "COM", "900001"),
      entry("07:00", "break"),
      entry("07:10", "COM"),
      entry("08:00", "COM", "900002"),
      entry("09:00", "COM", "900002"),
      entry("10:00", "end"),
    ];
    expect(vehicleChanges(entries)).toEqual([
      { index: 0, start: "05:15", vehicle: "900001", previous: null },
      { index: 4, start: "08:00", vehicle: "900002", previous: "900001" },
    ]);
  });

  it("returns nothing when no card names a vehicle", () => {
    expect(vehicleChanges([entry("05:15", "HLP"), entry("06:00", "end")])).toEqual([]);
  });
});

describe("firstDutyDate", () => {
  const dated = (date: string): DutyVersion => ({ ...V203_WEEK, id: `203-${date}`, date });

  it("keeps the day itself when a version could apply", () => {
    // Tuesday 8 December 2026, V203_WEEK runs on weekdays.
    expect(firstDutyDate([V203_WEEK], "20261208")).toBe("20261208");
  });

  it("moves a Sunday to the next weekday a version lists", () => {
    // Sunday 6 December 2026 -> Monday 7.
    expect(firstDutyDate([V203_WEEK], "20261206")).toBe("20261207");
  });

  it("uses the dates of versions read for one day only", () => {
    expect(firstDutyDate([dated("20261209")], "20261206")).toBe("20261209");
  });

  it("skips days outside a version's validity", () => {
    const later: DutyVersion = { ...V203_WEEK, validFrom: "20261210" };
    expect(firstDutyDate([later], "20261207")).toBe("20261210");
  });

  it("crosses a month end", () => {
    expect(firstDutyDate([dated("20270104")], "20261230")).toBe("20270104");
  });

  it("includes the last day of the horizon", () => {
    // 6 + 14 = 20 December, the last day looked at.
    expect(firstDutyDate([dated("20261220")], "20261206")).toBe("20261220");
    expect(firstDutyDate([dated("20261221")], "20261206")).toBeNull();
  });

  it("returns null when nothing applies within the horizon", () => {
    expect(firstDutyDate([dated("20270301")], "20261206")).toBeNull();
    expect(firstDutyDate([], "20261206")).toBeNull();
  });
});

describe("plannedService", () => {
  const dated = (service: string, date: string): DutyVersion => ({ ...V203_WEEK, id: `${service}-${date}`, service, date });

  it("returns the service read for that exact date", () => {
    expect(plannedService([V203_WEEK, V207_WEEK, dated("202", "20261207")], "20261207")).toBe("202");
  });

  it("returns null when no version is dated that day", () => {
    expect(plannedService([V203_WEEK, dated("202", "20261207")], "20261208")).toBeNull();
  });

  it("returns null when two services are dated the same day", () => {
    expect(plannedService([dated("202", "20261207"), dated("203", "20261207")], "20261207")).toBeNull();
  });

  it("returns null when one service is read twice the same day", () => {
    // selectDutyVersion reports this case as ambiguous: preselecting it
    // would only open an error, so the driver picks instead.
    const again: DutyVersion = { ...dated("203", "20261209"), id: "203-20261209-b" };
    expect(plannedService([dated("203", "20261209"), again], "20261209")).toBeNull();
  });
});

describe("versionFitsDay and timetableDateFor", () => {
  const sunday: DutyVersion = { id: "201-NT7", service: "201", days: [7], dayCode: "DI", entries: [] };
  const school: DutyVersion = { id: "201-NSA", service: "201", days: [1, 2, 4, 5], dayCode: "N3", entries: [] };
  const dated: DutyVersion = { id: "202-20261207", service: "202", days: [1], dayCode: "N3", date: "20261207", entries: [] };

  it("accepts a version only on a day of its code and weekday", () => {
    expect(versionFitsDay(sunday, "20261213", dayCodeOn(FEED, "20261213", "L"))).toBe(true);
    expect(versionFitsDay(sunday, "20261212", dayCodeOn(FEED, "20261212", "L"))).toBe(false);
    expect(versionFitsDay(school, "20261214", dayCodeOn(FEED, "20261214", "L"))).toBe(true);
    expect(versionFitsDay(school, "20261221", dayCodeOn(FEED, "20261221", "L"))).toBe(false);
  });

  it("accepts a dated version on its own date only", () => {
    expect(versionFitsDay(dated, "20261207", { status: "unknown", reason: "no-service" })).toBe(true);
    expect(versionFitsDay(dated, "20261214", dayCodeOn(FEED, "20261214", "L"))).toBe(false);
  });

  it("keeps the picked date when the version fits it", () => {
    expect(timetableDateFor(sunday, FEED, "20261213", "L")).toBe("20261213");
  });

  it("borrows the closest fitting date, later first", () => {
    // Saturday 12 December: Sunday 13 is one day later, Sunday 6 six days earlier.
    expect(timetableDateFor(sunday, FEED, "20261212", "L")).toBe("20261213");
    // Monday 21 December is a holiday: the school version falls back to Friday 18.
    expect(timetableDateFor(school, FEED, "20261221", "L")).toBe("20261218");
  });

  it("returns null when nothing fits within the horizon", () => {
    expect(timetableDateFor(dated, FEED, "20261214", "L", 3)).toBeNull();
  });
});

describe("planDutyDay", () => {
  const sunday: DutyVersion = { id: "201-NT7", service: "201", days: [7], dayCode: "DI", entries: [] };
  const school: DutyVersion = { id: "201-NSA", service: "201", days: [1, 2, 4, 5], dayCode: "N3", entries: [] };
  const versions = [sunday, school];

  it("lets Copibus choose the version of the day", () => {
    expect(planDutyDay(versions, "201", "20261213", FEED, "L", true, null)).toEqual({ status: "ready", version: sunday, timetableYmd: "20261213" });
  });

  it("uses a version picked by hand on another kind of day", () => {
    expect(planDutyDay(versions, "201", "20261212", FEED, "L", true, "201-NT7")).toEqual({ status: "ready", version: sunday, timetableYmd: "20261213" });
  });

  it("reports the auto choice it could not make, so the driver can pick", () => {
    const plan = planDutyDay([sunday], "201", "20261212", FEED, "L", true, null);
    expect(plan.status).toBe("unselected");
  });

  it("borrows a covered date for a picked version on a date past the timetables", () => {
    // Monday 15 February 2027 is after the feed's last day (9 February).
    expect(planDutyDay(versions, "201", "20270215", FEED, "L", false, "201-NSA")).toEqual({ status: "ready", version: school, timetableYmd: "20270209" });
    expect(planDutyDay(versions, "201", "20270215", FEED, "L", false, null)).toEqual({ status: "out-of-range" });
  });

  it("ignores a picked id that belongs to no version of the service", () => {
    expect(planDutyDay(versions, "202", "20261213", FEED, "L", true, "201-NT7").status).toBe("unselected");
  });

  it("says when a picked version fits no loaded date", () => {
    const dated: DutyVersion = { id: "201-20250101", service: "201", days: [3], dayCode: "N3", date: "20250101", entries: [] };
    expect(planDutyDay([dated], "201", "20261216", FEED, "L", true, "201-20250101")).toEqual({ status: "no-timetable", version: dated });
  });
});

describe("serviceVersionsOn", () => {
  const v201 = (id: string, days: DutyVersion["days"], dayCode: DutyVersion["dayCode"]): DutyVersion => ({
    id,
    service: "201",
    days,
    dayCode,
    entries: [],
  });
  const NSA = v201("201-NSA", [1, 2, 4, 5], "N3");
  const NS3 = v201("201-NS3", [3], "ME");
  const NT7 = v201("201-NT7", [7], "DI");
  const ALL = [NSA, NS3, NT7];

  it("gives the Sunday version alone on a Sunday, never the union of all versions", () => {
    expect(serviceVersionsOn(ALL, "201", "20261213", dayCodeOn(FEED, "20261213", "L"))).toEqual([NT7]);
  });

  it("gives the Wednesday version alone on a school Wednesday", () => {
    expect(serviceVersionsOn(ALL, "201", "20261209", dayCodeOn(FEED, "20261209", "L"))).toEqual([NS3]);
  });

  it("gives the weekday version on a school Thursday", () => {
    expect(serviceVersionsOn(ALL, "201", "20261210", dayCodeOn(FEED, "20261210", "L"))).toEqual([NSA]);
  });

  it("gives nothing on a Saturday, for which no sheet exists", () => {
    expect(serviceVersionsOn(ALL, "201", "20261212", dayCodeOn(FEED, "20261212", "L"))).toEqual([]);
  });

  it("falls back to the weekday when the feed is not loaded", () => {
    expect(serviceVersionsOn(ALL, "201", "20261213", null)).toEqual([NT7]);
    expect(serviceVersionsOn(ALL, "201", "20261209", null)).toEqual([NS3]);
  });

  it("prefers a version read for that exact date", () => {
    const dated: DutyVersion = { ...NSA, id: "201-20261210", days: [4], date: "20261210" };
    expect(serviceVersionsOn([...ALL, dated], "201", "20261210", null)).toEqual([dated]);
  });

  it("leaves out other services' versions running the same day", () => {
    const other: DutyVersion = { ...NSA, id: "203-NSA", service: "203" };
    expect(serviceVersionsOn([...ALL, other], "201", "20261210", dayCodeOn(FEED, "20261210", "L"))).toEqual([NSA]);
    expect(serviceVersionsOn([...ALL, other], "201", "20261210", null)).toEqual([NSA]);
  });

  it("leaves out a same-weekday version whose day code does not match", () => {
    const holiday = v201("201-VA", [1, 2, 3, 4, 5], "VA");
    expect(serviceVersionsOn([...ALL, holiday], "201", "20261210", dayCodeOn(FEED, "20261210", "L"))).toEqual([NSA]);
  });

  it("shows no weekday version when the loaded feed leaves the day code unresolved", () => {
    const unknown = { status: "unknown", reason: "no-service" } as const;
    expect(serviceVersionsOn(ALL, "201", "20261213", unknown)).toEqual([]);
    const dated: DutyVersion = { ...NT7, id: "201-20261213", date: "20261213" };
    expect(serviceVersionsOn([...ALL, dated], "201", "20261213", unknown)).toEqual([dated]);
  });

  it("returns every candidate when versions overlap, without merging them", () => {
    const twin = { ...NSA, id: "201-NSA-bis" };
    expect(serviceVersionsOn([...ALL, twin], "201", "20261210", dayCodeOn(FEED, "20261210", "L"))).toEqual([NSA, twin]);
  });
});

describe("versionsForDepot", () => {
  const end: DutyEntry = { start: "20:20", kind: "end", place: "Banneux Dépôt", vehicle: null };
  const v = (id: string, over: Partial<DutyVersion> = {}): DutyVersion => ({ id, service: "201", days: [7], dayCode: "DI", entries: [end], ...over });
  const banneux = v("201-NT7");
  const sprimont = v("201-NT7-SPR", { depot: "Sprimont" });
  const weekday = v("201-NSA", { days: [1, 2, 4, 5], dayCode: "N3" });

  it("keeps the chosen depot's sheet when both depots have one for the same days", () => {
    expect(versionsForDepot([banneux, sprimont, weekday], "Sprimont").map((x) => x.id)).toEqual(["201-NT7-SPR", "201-NSA"]);
    expect(versionsForDepot([banneux, sprimont, weekday], "Banneux").map((x) => x.id)).toEqual(["201-NT7", "201-NSA"]);
  });

  it("drops the other depot's sheet when it could apply on the same date, even with other days or dates", () => {
    const wider = v("201-NT7-FE-SPR", { days: [6, 7], depot: "Sprimont", validFrom: "20261201" });
    expect(versionsForDepot([banneux, wider], "Banneux").map((x) => x.id)).toEqual(["201-NT7"]);
  });

  it("keeps a sheet that exists for one depot only", () => {
    expect(versionsForDepot([sprimont], "Banneux").map((x) => x.id)).toEqual(["201-NT7-SPR"]);
  });
});
