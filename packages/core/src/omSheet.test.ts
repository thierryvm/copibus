import { describe, expect, it } from "vitest";

import { LINE_PACKAGE_FORMAT, type LinePackage, type Service } from "./network.ts";
import { buildOmDraft, cleanOmPlace, omBlockers, omDayCode, omDays, omToVersion, parseOmSheet, readOmMask, tidyStopName } from "./omSheet.ts";

// Invented line, trips and sheet: the layout mirrors a depot binder page, the content is made up.
const weekdays: Service = { id: "wk", days: "1111100", start: "20261201", end: "20261231", add: [], remove: [] };
const R64 = "gr:tec:L0064-24183";

const l64: LinePackage = {
  format: LINE_PACKAGE_FORMAT,
  source: {
    operator: "TEC",
    attribution: "test",
    portal_url: "https://example.invalid",
    licence: "CC BY 4.0",
    licence_url: "https://example.invalid",
    modified: "m",
    feed_version: "1",
    feed_start: "20261201",
    feed_end: "20261231",
  },
  route: { id: R64, short_name: "64", long_name: "Test", color: "000000", text_color: "FFFFFF" },
  stops: [
    { id: "a", name: "ALPHA Place", lat: 50.5, lon: 5.7, quai: null, parent: null, parent_name: null },
    { id: "b", name: "BETA Gare SNCB", lat: 50.51, lon: 5.7, quai: null, parent: null, parent_name: null },
  ],
  patterns: [
    { dir: 0, stops: ["a", "b"], dist_m: [0, 1100], shape: "" },
    { dir: 1, stops: ["b", "a"], dist_m: [0, 1100], shape: "" },
  ],
  time_profiles: [[0, 1800]],
  headsigns: ["BETA Gare SNCB", "ALPHA Place"],
  services: [weekdays],
  trips_columns: ["pattern", "profile", "start_s", "service", "headsign", "block_id", "trip_id", "trip_short_name"],
  trips: [
    [0, 0, 25_200, 0, 0, "B1", "t1", "12"], // 07:00 → 07:30
    [1, 0, 27_000, 0, 1, "B1", "t2", "15"], // 07:30 → 08:00
    [0, 0, 39_600, 0, 0, "B1", "t3", "18"], // 11:00 → 11:30
  ],
};

const MONDAY = "20261207";

const SHEET = `Période : Période scolaire Validité : 12*45***
OM: 999 Version : NSA
Libellé : 999 PS 12*45 Déb Serv 1:
: 06:40 Déb Serv 2: 10:45
Fin Serv 1 : 08:15 Fin Serv2: 11:50
A VIDE
OUT Banneux Dépôt 06:45 Alpha, Place 07:00
123456 64 0064 12 OUT ALPHA Alpha Place 07:00 Beta, Gare SNCB 07:30 via Gamma
123456 64 0064 “ OUT Beta, Gare SNCB 07:30 Alpha, Place 08:00
AVIDE OUT Alpha, Place 08:00 Banneux Dépôt 08:10
A VIDE OUT Banneux Dépôt 10:50 Alpha, Place 11:00
654321 64 0064 18 OUT Alpha, Place 41:00 Beta, Gare SNCB 11:30
AVIDE OUT Beta, Gare SNCB 11:30 Banneux Dépôt 11:45
Cet OM vous sera rémunéré comme suit : Temps de travail : 02:40
Lors de votre retour au dépôt, il est obligatoire de fermer les portes à l'aide de la clé carrée`;

describe("parseOmSheet", () => {
  it("reads the header", () => {
    const { header } = parseOmSheet([SHEET]);
    expect(header).toEqual({
      service: "999",
      variant: "NSA",
      mask: "12*45***",
      period: "scolaire",
      starts: ["06:40", "10:45", null],
      ends: ["08:15", "11:50", null],
      workTime: "02:40",
      squareKey: true,
    });
  });

  it("reads courses and empty runs, keeping an unreadable trip number as null", () => {
    const { rows } = parseOmSheet([SHEET]);
    expect(rows.map((r) => [r.kind, r.line, r.voyage, r.times[0]])).toEqual([
      ["HLP", null, null, "06:45"],
      ["COM", "64", "12", "07:00"],
      ["COM", "64", null, "07:30"],
      ["HLP", null, null, "08:00"],
      ["HLP", null, null, "10:50"],
      ["COM", "64", "18", "11:00"],
      ["HLP", null, null, "11:30"],
    ]);
    expect(rows[5]?.repaired).toEqual(["11:00"]);
    expect(rows[1]?.vehicle).toBe("123456");
    expect(rows[1]?.via).toBe("Gamma");
  });

  it("reads a one-course page", () => {
    const { voyages } = parseOmSheet(["Service : 999 Version : NSA N° Ligne : 64 N° Voyage : 15 NUM. VOITURE : 123456"]);
    expect(voyages).toEqual([{ line: "64", voyage: "15", vehicle: "123456" }]);
  });
});

describe("buildOmDraft", () => {
  it("settles every course on the TEC timetable, the TEC times winning", () => {
    const draft = buildOmDraft(parseOmSheet([SHEET]), [l64], MONDAY);
    expect(draft.items.map((i) => [i.kind, i.start, i.course ?? "", i.place, i.vehicle, i.status])).toEqual([
      ["HLP", "06:45", "", "Banneux Dépôt", "123456", "ok"],
      ["COM", "07:00", "64-12", "Alpha, Place", "123456", "ok"],
      ["COM", "07:30", "64-15", "Beta, Gare SNCB", "123456", "check"],
      ["HLP", "08:00", "", "Alpha, Place", "123456", "ok"],
      ["HLP", "10:50", "", "Banneux Dépôt", "654321", "ok"],
      ["COM", "11:00", "64-18", "Alpha, Place", "654321", "ok"],
      ["HLP", "11:30", "", "Beta, Gare SNCB", "654321", "ok"],
    ]);
    expect(draft.checks).toEqual([]);
  });

  it("derives one unreadable shift time from the printed work time", () => {
    const draft = buildOmDraft(parseOmSheet([SHEET.replace("Déb Serv 2: 10:45", "Déb Serv 2 45")]), [l64], MONDAY);
    expect(draft.starts).toEqual(["06:40", "10:45"]);
    expect(draft.checks[0]).toContain("calculé avec le temps de travail");
  });

  it("blocks a course the timetable does not know", () => {
    const text = SHEET.replace("654321 64 0064 18 OUT Alpha, Place 41:00", "654321 64 0064 77 OUT Alpha, Place 11:05");
    const draft = buildOmDraft(parseOmSheet([text]), [l64], MONDAY);
    expect(omBlockers(draft, "999", [1, 2, 4, 5]).some((b) => b.includes("aucune course TEC"))).toBe(true);
  });

  it("keeps a course whose times are unreadable when its number is legible", () => {
    const text = SHEET.replace("654321 64 0064 18 OUT Alpha, Place 41:00 Beta, Gare SNCB 11:30", "654321 64 0064 18 OUT Alpha, Place 9I:O0 Beta, Gare SNCB 1I:3O");
    const draft = buildOmDraft(parseOmSheet([text]), [l64], MONDAY);
    expect(draft.items.find((i) => i.course === "64-18")?.start).toBe("11:00");
  });

  it("warns when a course ends elsewhere than the next task starts", () => {
    const text = SHEET.replace("123456 64 0064 “ OUT Beta, Gare SNCB 07:30 Alpha, Place 08:00\n", "");
    const draft = buildOmDraft(parseOmSheet([text]), [l64], MONDAY);
    expect(draft.checks.some((c) => c.includes("il manque peut-être une ligne"))).toBe(true);
  });

  it("finds a course whose line code was lost by its departure time and town", () => {
    // The OCR lost "123456 64 0064 12" and kept no "à vide": not an empty run, the 07:00 trip from Alpha.
    const text = SHEET.replace("123456 64 0064 12 OUT ALPHA Alpha Place 07:00", "f ; Les) OUT |Alpha Alpha Place 07:00");
    const draft = buildOmDraft(parseOmSheet([text]), [l64], MONDAY);
    const item = draft.items.find((i) => i.start === "07:00");
    expect([item?.kind, item?.course, item?.status]).toEqual(["COM", "64-12", "check"]);
  });

  it("merges two readings of the same photo", () => {
    const blurred = SHEET.replace("123456 64 0064 12 OUT ALPHA Alpha Place 07:00", "123456 64 0064 ii OUT ALPHA Alpha Place 07:0O");
    const draft = buildOmDraft(parseOmSheet([blurred, SHEET]), [l64], MONDAY);
    expect(draft.items.filter((i) => i.kind === "COM").map((i) => i.course)).toEqual(["64-12", "64-15", "64-18"]);
  });
});

describe("omToVersion", () => {
  it("builds a duty version with depot visits", () => {
    const sheet = parseOmSheet([SHEET]);
    const draft = buildOmDraft(sheet, [l64], MONDAY);
    const days = omDays(sheet.header.mask);
    const v = omToVersion(draft, { service: "999", variant: "NSA", days, dayCode: omDayCode(days, sheet.header.period), squareKey: true });
    expect(v.id).toBe("999-NSA-12*45**-N3");
    expect(v.entries.map((e) => `${e.start} ${e.kind}`)).toEqual([
      "06:40 other",
      "06:45 HLP",
      "07:00 COM",
      "07:30 COM",
      "08:00 HLP",
      "08:15 break",
      "10:45 other",
      "10:50 HLP",
      "11:00 COM",
      "11:30 HLP",
      "11:50 end",
    ]);
    expect(v.entries[5]?.note).toContain("clé carrée");
  });
});

describe("helpers", () => {
  it("reads masks strictly", () => {
    expect(readOmMask("**3*****")).toBe("**3*****");
    expect(readOmMask("******78")).toBe("******78");
    expect(readOmMask("1*3*5*7*9")).toBeNull();
    expect(readOmMask("2*******")).toBeNull();
  });

  it("cleans places", () => {
    expect(cleanOmPlace("SPA Spa Pompea Ce ‘")).toBe("Spa Pompea");
    expect(cleanOmPlace(" Aywaille, Gare SNCB ")).toBe("Aywaille Gare SNCB");
    expect(tidyStopName("LIEGE Gare des Guillemins")).toBe("Liège, Gare des Guillemins");
  });

  it("suggests the day code", () => {
    expect(omDayCode([3], "scolaire")).toBe("ME");
    expect(omDayCode([1, 2, 4, 5], "vacances")).toBe("VA");
    expect(omDayCode([7], "toujours")).toBe("DI");
  });
});
