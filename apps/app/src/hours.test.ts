import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { formatDuration, parseDutyFile, totalHours } from "@copibus/core";
import { applyPlanning, parsePlanning, planningHistoryCsv } from "./planning.ts";
import { allDayHours, dayHours, readTypedHours, saveTypedHours } from "./hours.ts";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    dispatchEvent: () => true,
  });
});
afterEach(() => vi.unstubAllGlobals());

const versions = parseDutyFile(JSON.parse(readFileSync(new URL("../public/data/duties.json", import.meta.url), "utf8")));
// An invented week: shipped service hours, dates of no one's planning.
const week = "20270111.202.0544.1115,20270112.203.0548.1757,20270113.203.0548.1807,20270114.202.0544.1115,20270115.202.0544.1115,20270116.D,20270117.201.0824.2020";

describe("hours worked", () => {
  it("takes TTE and TD from the one shipped version that matches the planning's hours", () => {
    applyPlanning(parsePlanning(week));
    expect(dayHours(versions, "20270111")).toMatchObject({ service: "202", work: 330, duty: 331, span: 331, source: "sheet" });
    expect(dayHours(versions, "20270117")).toMatchObject({ service: "201", work: 543, duty: 582, source: "sheet" });
    // 203 on a Wednesday (NS3), ending 18:07 as Mon planning says: TTE 8:42, TD + 0:32 parking premium.
    // The paper sheet says 8:47 because it ends the day at 18:12.
    expect(dayHours(versions, "20270113")).toMatchObject({ service: "203", work: 522, duty: 554, source: "sheet" });
    expect(dayHours(versions, "20270116")).toBeNull();
  });
  it("never takes a version whose hours differ from the planning", () => {
    applyPlanning(parsePlanning("20270111.202.0600.1115"));
    expect(dayHours(versions, "20270111")).toMatchObject({ work: null });
  });
  it("prefers what the driver copied from Mon planning", () => {
    applyPlanning(parsePlanning(week));
    expect(saveTypedHours("20270113", { work: "7:40", duty: "" })).toBe(true);
    expect(readTypedHours("20270113")).toEqual({ work: "07:40", duty: null });
    expect(dayHours(versions, "20270113")).toMatchObject({ work: 460, duty: null, source: "planning" });
    expect(saveTypedHours("20270113", { work: "08:00", duty: "07:00" })).toBe(false);
    expect(saveTypedHours("20270113", { work: "huit", duty: "" })).toBe(false);
    const t = totalHours(allDayHours([...store.keys()], versions));
    expect(t.days).toBe(6);
    expect(t.missing).toBe(0);
    expect(formatDuration(t.work)).toBe("40 h 26");
  });
  it("adds TTE, TD and their source to the history file", () => {
    applyPlanning(parsePlanning(week));
    const { csv } = planningHistoryCsv([...store.keys()], (ymd) => {
      const h = dayHours(versions, ymd);
      return h && h.work !== null ? { work: String(h.work), duty: String(h.duty), source: "feuille" } : null;
    });
    const lines = csv.trim().split(/\r?\n/);
    expect(lines[0]).toBe("Date;Service;Début;Fin;Amplitude;Reçu le;État;TTE;TD;Source des heures");
    expect(lines.find((l) => l.startsWith("11/01/2027"))).toMatch(/;actuel;330;331;feuille$/);
    expect(lines.find((l) => l.startsWith("16/01/2027"))).toMatch(/;D;.*;actuel;;;$/);
  });
});

describe("typed durations", () => {
  it("reads what a normal keyboard gives", async () => {
    const { normalizeDuration } = await import("./hours.ts");
    expect(normalizeDuration("07:53")).toBe("07:53");
    expect(normalizeDuration("7:53")).toBe("07:53");
    expect(normalizeDuration("7h53")).toBe("07:53");
    expect(normalizeDuration("7 H 53")).toBe("07:53");
    expect(normalizeDuration("753")).toBe("07:53");
    expect(normalizeDuration("0753")).toBe("07:53");
    expect(normalizeDuration("10.12")).toBe("10:12");
    expect(normalizeDuration("07")).toBeNull();
    expect(normalizeDuration("7:75")).toBeNull();
    expect(normalizeDuration("")).toBeNull();
  });
});
