import { describe, expect, it } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { relativeDay, shiftYmd, versionBreaks, versionHours, versionLabel } from "./ServiceCard.tsx";

const sunday: DutyVersion = {
  id: "201-NT7",
  service: "201",
  days: [7],
  dayCode: "DI",
  entries: [
    { start: "08:24", kind: "other", place: "Dépôt", vehicle: null },
    { start: "15:33", kind: "break", place: "Dépôt", vehicle: null },
    { start: "17:47", kind: "other", place: "Dépôt", vehicle: null },
    { start: "20:20", kind: "end", place: "Dépôt", vehicle: null },
  ],
};

describe("day navigation", () => {
  it("names days around today", () => {
    expect(relativeDay("20261213", "20261213")).toBe("Aujourd'hui");
    expect(relativeDay("20261214", "20261213")).toBe("Demain");
    expect(relativeDay("20261212", "20261213")).toBe("Hier");
    expect(relativeDay("20261217", "20261213")).toBe("Dans 4 jours");
    expect(relativeDay("20261210", "20261213")).toBe("Il y a 3 jours");
  });
  it("crosses months, years and the spring clock change", () => {
    expect(shiftYmd("20261231", 1)).toBe("20270101");
    expect(shiftYmd("20270301", -1)).toBe("20270228");
    expect(shiftYmd("20270328", 1)).toBe("20270329");
    expect(relativeDay("20270329", "20270328")).toBe("Demain");
  });
});

describe("version summary", () => {
  it("reads the Sunday 201 as on the sheet", () => {
    expect(versionLabel(sunday)).toBe("Dimanche");
    expect(versionHours(sunday)).toBe("08:24 → 20:20");
    expect(versionBreaks(sunday)).toEqual(["coupure 15:33 → 17:47"]);
  });
  it("adds the days when the day code does not name them", () => {
    expect(versionLabel({ ...sunday, days: [1, 2, 4, 5], dayCode: "N3" })).toBe("Jour scolaire · lu\u00a0ma\u00a0je\u00a0ve");
  });
});
