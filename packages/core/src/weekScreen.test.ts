import { describe, expect, it } from "vitest";
import { parseWeekScreens } from "./weekScreen.ts";

// What Tesseract gives for the two columns of the Keolis week list (order varies).
const SCREEN = `MON PLANNING
dimanche 13 201
décembre 08:24 -- 20:20
lundi 14 RH
décembre
mardi 15
décembre 202
05:44 — 11:15
mercredi 16 205
décembre 06:43 --13:44
jeudi 17 décembre 203 05:48 --17:57
vendredi 18 204
decembre 06:23 -- 18:26
samedi 19 D
décembre
dimanche 20 MALRH
décembre`;

describe("week screen", () => {
  it("reads each day of the Mon planning list, services and days off", () => {
    const days = parseWeekScreens([SCREEN], "20261213");
    expect(days).toEqual([
      { ymd: "20261213", service: "201", start: "08:24", end: "20:20" },
      { ymd: "20261214", off: "RH" },
      { ymd: "20261215", service: "202", start: "05:44", end: "11:15" },
      { ymd: "20261216", service: "205", start: "06:43", end: "13:44" },
      { ymd: "20261217", service: "203", start: "05:48", end: "17:57" },
      { ymd: "20261218", service: "204", start: "06:23", end: "18:26" },
      { ymd: "20261219", off: "D" },
      { ymd: "20261220", off: "MALRH" },
    ]);
  });

  it("drops a day whose weekday does not match its date, and reads across the new year", () => {
    expect(parseWeekScreens(["lundi 13 décembre 201 08:24 20:20"], "20261213")).toEqual([]);
    expect(parseWeekScreens(["vendredi 1 janvier RH"], "20261230")).toEqual([{ ymd: "20270101", off: "RH" }]);
    // A public holiday off keeps its number.
    expect(parseWeekScreens(["vendredi 1 janvier | JF12"], "20261230")).toEqual([{ ymd: "20270101", off: "JF12" }]);
    // The OCR may lowercase it, turn the J into a bar or split the number off.
    for (const raw of ["Jf 38", "|F38", "jf38", "| F 38"]) {
      expect(parseWeekScreens([`vendredi 25 décembre ${raw}`], "20261221")).toEqual([{ ymd: "20261225", off: "JF38" }]);
    }
  });

  it("keeps the latest screenshot when two show the same day", () => {
    const days = parseWeekScreens(["dimanche 13 décembre 201 08:24 20:20", "dimanche 13 décembre 207 07:29 19:52"], "20261213");
    expect(days).toEqual([{ ymd: "20261213", service: "207", start: "07:29", end: "19:52" }]);
  });
});
