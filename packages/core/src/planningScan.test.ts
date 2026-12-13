// Synthetic planning: same layout and OCR noise as real screenshots, but an
// invented service, places, vehicle and courses (ported from the spike).
import { describe, expect, it } from "vitest";
import { parseDutyFile } from "./dutyFile.ts";
import { cleanPlace, mergeScreens, parseScreen, readMask, scanDays, scanToVersion, splitServiceCode, suggestDayCode } from "./planningScan.ts";

// Screen 1: no status bar, service code, place on the next line, "00/10"
// read for "00:10", the place wraps on two lines.
const SCREEN_1 = `MON PLANNING
J
V
30
LISTE DES TÂCHES
SYNTHÉSE
999 XX
05:00 © Villeneuve Dépôt
Type
Ligne
COM
T900Z
Durée
00/10
05:10 ©
Villeneuve.DBépôt
Type
Ligne
HLP
T900Z
Durée
00:05
Véhicule
900001
05:15 O0 Villeneuve.Place
Type
Ligne
COM
T900Z
Durée
00:30
[=
`;

// Screen 2: status bar, overlap on 05:15 with the fields that screen 1 cut
// off, a wrapped place, a short break.
const SCREEN_2 = `12:34
ul > C
MON PLANNING
05:15 e Villeneuve.Place
Type
Ligne
COM
T900Z
Durée
00:30
Véhicule
900001
Numéro de course
12-3
Obs : 5/3"
05:45 } Bourg.Bourg, Grand
Place Quai A
Coupure
7 mn
05:52 ô Bourg.Bourg, Grand
Place Quai A
Type Ligne
COM T900Z
Durée
00:20
[=
`;

// Screen 3: starts with an orphan fragment (its "00:20" must not become a
// start time), "Type"/"COM" on one line, a long break, the end of service
// and footer noise.
const SCREEN_3 = `12:35
lc
MON PLANNING
Type
Ligne
COM
T900Z
Durée
00:20
Véhicule
900001
Numéro de course
12-4
Obs : 6] *3*
06:12 QD
Villeneuve.DBépôt
Type
Ligne
COM
T900Z
Durée
00:05
06:17 Q
Coupure
5h 40 mn
11:57 O  Villeneuve.DBépôt
—
[=
à eu
`;


describe("parseScreen", () => {
  it("drops icon noise and fixes Dépôt", () => {
    expect(cleanPlace("© Villeneuve.DBépôt")).toBe("Villeneuve.Dépôt");
    expect(cleanPlace("_ O0")).toBeNull();
    expect(cleanPlace("} Bourg.Bourg, Grand")).toBe("Bourg.Bourg, Grand");
    expect(cleanPlace("Q")).toBeNull();
  });
  it("reads the service code and the first entries", () => {
    const s = parseScreen(SCREEN_1);
    expect(s.service).toBe("999 XX");
    expect(s.entries.map((e) => [e.start, e.place, e.type, e.durationMin, e.vehicle])).toEqual([
      ["05:00", "Villeneuve Dépôt", "COM", 10, null],
      ["05:10", "Villeneuve.Dépôt", "HLP", 5, "900001"],
      ["05:15", "Villeneuve.Place", "COM", 30, null],
    ]);
  });
  it("ignores the orphan fragment at the top", () => {
    expect(parseScreen(SCREEN_3).entries.map((e) => e.start)).toEqual(["06:12", "06:17", "11:57"]);
  });
  it("reads a wrapped place and a break", () => {
    const s = parseScreen(SCREEN_2);
    const brk = s.entries.find((e) => e.start === "05:45");
    expect(brk?.place).toBe("Bourg.Bourg, Grand Place Quai A");
    expect(brk?.kind).toBe("break");
    expect(brk?.durationMin).toBe(7);
    const next = s.entries.find((e) => e.start === "05:52");
    expect(next?.type).toBe("COM");
    expect(next?.line).toBe("T900Z");
  });
  it("skips a time with no place and no card after it", () => {
    const cut = SCREEN_1.replace("SYNTHÉSE\n999 XX\n", "SYNTHÉSE\n999 XX\n00:19\nVéhicule\n900001\n");
    expect(parseScreen(cut).entries.map((e) => e.start)).toEqual(["05:00", "05:10", "05:15"]);
    const noHeader = SCREEN_2.replace("MON PLANNING\n", "");
    expect(parseScreen(noHeader).entries[0]?.start).toBe("05:15");
  });
  it("reads the day mask of the Obs box, never a garbled one", () => {
    const s = parseScreen("MON PLANNING\n05:00 © Villeneuve.Dépôt\nType\nCOM\nDurée\n00:10\nObs : 206|12*45\n05:10 © Villeneuve.Place\n—\n");
    expect(s.entries[0]?.obs).toBe(206);
    expect(s.entries[0]?.mask).toBe("12*45**");
    expect(readMask("**3**")).toBe("**3****");
    expect(readMask("******7")).toBe("******7");
    expect(readMask("13*45")).toBeNull();
    expect(readMask("*****")).toBeNull();
    const garbled = parseScreen("MON PLANNING\n05:00 © Villeneuve.Dépôt\nType\nCOM\nDurée\n00:10\nObs : 206|13*45\n05:10 © Villeneuve.Place\n—\n");
    expect(garbled.entries[0]?.mask).toBeNull();
  });
  it("never reads minutes past 59 and keeps place words like « La »", () => {
    const s = parseScreen("MON PLANNING\n05:75 © Villeneuve.Dépôt\n05:10 QD La Reid.Institut\n—\n");
    expect(s.entries.map((e) => e.start)).toEqual(["05:10"]);
    expect(cleanPlace("QD La Reid.Institut")).toBe("La Reid.Institut");
  });
});

describe("mergeScreens", () => {
  it("rebuilds the whole day", () => {
    const day = mergeScreens([SCREEN_1, SCREEN_2, SCREEN_3].map(parseScreen));
    expect(day.service).toBe("999 XX");
    expect(day.checks).toEqual([]);
    expect(day.tasks.map((t) => [t.start, t.place, t.kind, t.type, t.durationMin, t.vehicle, t.course, t.obs])).toEqual([
      ["05:00", "Villeneuve.Dépôt", "task", "COM", 10, null, null, null],
      ["05:10", "Villeneuve.Dépôt", "task", "HLP", 5, "900001", null, null],
      ["05:15", "Villeneuve.Place", "task", "COM", 30, "900001", "12-3", 5],
      ["05:45", "Bourg.Bourg, Grand Place Quai A", "break", null, 7, null, null, null],
      ["05:52", "Bourg.Bourg, Grand Place Quai A", "task", "COM", 20, null, null, null],
      ["06:12", "Villeneuve.Dépôt", "task", "COM", 5, null, null, null],
      ["06:17", null, "break", null, 340, null, null, null],
      ["11:57", "Villeneuve.Dépôt", "end", null, null, null, null, null],
    ]);
  });
  it("flags a misread duration", () => {
    const bad = SCREEN_1.replace("00/10", "00:16");
    const day = mergeScreens([bad, SCREEN_2, SCREEN_3].map(parseScreen));
    expect(day.checks).toHaveLength(1);
    expect(day.checks[0]).toContain("05:00 + 16 min = 05:16");
  });
  it("flags a missing screenshot", () => {
    const day = mergeScreens([SCREEN_1, SCREEN_3].map(parseScreen));
    expect(day.checks.some((c) => c.startsWith("05:15 + 30 min"))).toBe(true);
  });
  it("flags a day that does not start at the depot", () => {
    const day = mergeScreens([SCREEN_2].map(parseScreen));
    expect(day.checks.some((c) => c.includes("hors du dépôt"))).toBe(true);
  });
  it("counts past midnight like GTFS", () => {
    const late = "MON PLANNING\n998 XX\n23:50 © Villeneuve.Dépôt\nType\nLigne\nCOM\nT900Z\nDurée\n00:30\n00:20 O Villeneuve.DBépôt\n—\n";
    const day = mergeScreens([parseScreen(late)]);
    expect(day.tasks.map((t) => [t.start, t.kind])).toEqual([
      ["23:50", "task"],
      ["24:20", "end"],
    ]);
    expect(day.checks).toEqual([]);
  });
});

describe("scanToVersion", () => {
  it("gives a duty version the app accepts", () => {
    const day = mergeScreens([SCREEN_1, SCREEN_2, SCREEN_3].map(parseScreen));
    const { number, variant } = splitServiceCode(day.service ?? "");
    expect([number, variant]).toEqual(["999", "XX"]);
    const version = scanToVersion(day, number, variant, [1, 2, 4, 5], "N3");
    expect(version?.id).toBe("999-XX-12*45**-N3");
    expect(version?.entries.map((e) => e.kind)).toEqual(["COM", "HLP", "COM", "break", "COM", "COM", "break", "end"]);
    expect(() => parseDutyFile({ format: "copibus-duties/1", versions: [version] })).not.toThrow();
  });
  it("suggests a day code from the mask, never more", () => {
    expect(suggestDayCode([3])).toBe("ME");
    expect(suggestDayCode([7])).toBe("DI");
    expect(suggestDayCode([6])).toBe("SA");
    expect(suggestDayCode([1, 2, 4, 5])).toBe("N3");
  });
  it("reads the days of the mask most tasks carry", () => {
    const day = mergeScreens([parseScreen("MON PLANNING\n05:00 © Villeneuve.Dépôt\nType\nCOM\nDurée\n00:10\nObs : 206|**3**\n05:10 © Villeneuve.Place\n—\n")]);
    expect(scanDays(day)).toEqual([3]);
  });
});
