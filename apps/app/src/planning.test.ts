import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { savedOrPlannedService } from "./data.ts";
import { applyPlanning, importPlanningText, parsePlanning, planHours, planningHistoryCsv, readPlanDay, readPlanLog, withinWindow } from "./planning.ts";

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

const versions: DutyVersion[] = [{ id: "201-NT7", service: "201", days: [7], dayCode: "DI", entries: [] }];

describe("planning link", () => {
  it("reads services with hours and days without service, and drops the rest", () => {
    const days = parsePlanning("20261213.201.0824.2020,20261214.RH,20261216.205.0643.1344,20261219.D,20261220.MALRH,2026121.5,20261340.201,x");
    expect([...days.keys()]).toEqual(["20261213", "20261214", "20261216", "20261219", "20261220"]);
    expect(days.get("20261213")).toEqual({ service: "201", start: "08:24", end: "20:20" });
    expect(days.get("20261214")).toEqual({ off: "RH" });
    expect(parsePlanning("20261225.JF12").get("20261225")).toEqual({ off: "JF12" });
  });
  it("makes the planning the day's choice, even for a service Copibus does not know yet", () => {
    applyPlanning(parsePlanning("20261213.201.0824.2020,20261214.RH,20261216.205.0643.1344"));
    const services = ["201"];
    expect(savedOrPlannedService(versions, services, "20261213")).toBe("201");
    expect(savedOrPlannedService(versions, services, "20261214")).toBeNull();
    expect(savedOrPlannedService(versions, services, "20261216")).toBe("205");
    expect(planHours(readPlanDay("20261216"))).toBe("06:43 → 13:44");
    expect(readPlanDay("20261214")).toEqual({ off: "RH" });
  });
  it("still ignores a saved service that neither the catalogue nor the planning names", () => {
    store.set("copibus.service.20261217", "999");
    expect(savedOrPlannedService(versions, ["201"], "20261217")).toBeNull();
  });
  it("only takes days around today", () => {
    expect(withinWindow("20261213", "20261213")).toBe(true);
    expect(withinWindow("20261206", "20261213")).toBe(true);
    expect(withinWindow("20261205", "20261213")).toBe(false);
    expect(withinWindow("20270213", "20261213")).toBe(true);
    expect(withinWindow("20270214", "20261213")).toBe(false);
  });
  it("takes a pasted link or its bare list, since an iPhone app does not see Safari's storage", () => {
    expect(importPlanningText("https://example.org/#/week?planning=20261214.205.0643.2004%2C20261215.RH", "20261213")).toMatchObject({ found: 2, saved: 2 });
    expect(readPlanDay("20261214")).toEqual({ service: "205", start: "06:43", end: "20:04" });
    expect(importPlanningText("  20261216.205.0643.1344,20261217.RH \n", "20261213")).toEqual({ found: 2, saved: 2, last: "20261217" });
    expect(readPlanDay("20261217")).toEqual({ off: "RH" });
    expect(importPlanningText("bonjour", "20261213")).toMatchObject({ found: 0, saved: 0, last: null });
    expect(importPlanningText("20250101.201", "20261213")).toMatchObject({ found: 0, saved: 0, last: null });
  });
  it("tells a refused storage apart from an empty planning", () => {
    vi.stubGlobal("window", {
      localStorage: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => undefined,
      },
      dispatchEvent: () => true,
    });
    expect(importPlanningText("20261214.205.0643.2004", "20261213")).toMatchObject({ found: 1, saved: 0, last: null });
  });
});

describe("planning history", () => {
  it("keeps a replaced planning and exports every day with its hours", () => {
    applyPlanning(parsePlanning("20261216.205.0643.1344,20261217.RH"), new Date("2026-12-13T10:00:00Z"));
    applyPlanning(parsePlanning("20261216.204.0623.1826,20261217.RH"), new Date("2026-12-14T10:00:00Z"));
    expect(readPlanLog("20261216")).toEqual([{ replaced: "2026-12-14T10:00:00.000Z", day: { service: "205", start: "06:43", end: "13:44" } }]);
    expect(readPlanLog("20261217")).toEqual([]);
    const { csv, days } = planningHistoryCsv([...store.keys()]);
    expect(days).toBeGreaterThanOrEqual(2);
    expect(csv).toContain("16/12/2026;205;06:43;13:44;07:01;;remplacé le 2026-12-14");
    expect(csv).toContain("16/12/2026;204;06:23;18:26;12:03;2026-12-14;actuel");
    expect(csv).toContain("17/12/2026;RH;;;;2026-12-13;actuel");
  });
});


describe("planning from screenshots", () => {
  it("saves the days read on Mon planning, with the same history as a link", async () => {
    const { importPlanningDays, readPlanDay, readPlanLog } = await import("./planning.ts");
    const first = importPlanningDays(
      [
        { ymd: "20261213", service: "201", start: "08:24", end: "20:20" },
        { ymd: "20261214", off: "RH" },
        { ymd: "20200101", off: "RH" },
      ],
      "20261213",
    );
    expect(first).toEqual({ found: 2, saved: 2, last: "20261214" });
    expect(readPlanDay("20261214")).toMatchObject({ off: "RH" });
    importPlanningDays([{ ymd: "20261213", service: "207", start: "07:29", end: "19:52" }], "20261213");
    expect(readPlanDay("20261213")).toMatchObject({ service: "207" });
    expect(readPlanLog("20261213")[0]?.day).toMatchObject({ service: "201" });
  });
});

describe("planning history between devices", () => {
  it("takes back the phone's file on another device, twice without duplicates", async () => {
    const { applyPlanning, planningHistoryCsv, restorePlanningHistoryCsv, readPlanDay, readPlanLog } = await import("./planning.ts");
    applyPlanning(new Map([["20261213", { service: "201", start: "08:24", end: "20:20" }]]), new Date("2026-12-10T08:00:00Z"));
    applyPlanning(new Map([["20261213", { service: "207", start: "07:29", end: "19:52" }], ["20261214", { off: "RH" }]]), new Date("2026-12-12T08:00:00Z"));
    const { csv } = planningHistoryCsv([...store.keys()]);
    store.clear();
    expect(restorePlanningHistoryCsv(csv)).toBe(3);
    expect(readPlanDay("20261213")).toMatchObject({ service: "207", start: "07:29" });
    expect(readPlanDay("20261214")).toMatchObject({ off: "RH" });
    expect(readPlanLog("20261213").map((e) => e.day)).toEqual([{ service: "201", start: "08:24", end: "20:20" }]);
    expect(restorePlanningHistoryCsv(csv)).toBe(0);
    expect(planningHistoryCsv([...store.keys()]).csv).toBe(csv);
  });

  it("brings back typed hours, never over hours already typed", async () => {
    const { restorePlanningHistoryCsv } = await import("./planning.ts");
    const head = "Date;Service;Début;Fin;Amplitude;Reçu le;État;TTE;TD;Source des heures";
    const csv = [head, "05/01/2027;202;05:44;11:15;05:31;;actuel;05:30;05:31;Mon planning", "06/01/2027;202;05:44;11:15;05:31;;actuel;05:30;05:31;fiche du service"].join("\r\n");
    store.set("copibus.hours.20270105", JSON.stringify({ work: "01:00" }));
    store.delete("copibus.plan.20270105");
    restorePlanningHistoryCsv(csv);
    expect(JSON.parse(store.get("copibus.hours.20270105") ?? "{}")).toEqual({ work: "01:00" });
    store.delete("copibus.hours.20270105");
    store.delete("copibus.plan.20270105");
    restorePlanningHistoryCsv(csv);
    expect(JSON.parse(store.get("copibus.hours.20270105") ?? "{}")).toEqual({ work: "05:30", duty: "05:31" });
    expect(store.get("copibus.hours.20270106")).toBeUndefined();
  });

  it("a history link fills past days and typed hours without touching what is there", async () => {
    const { importPlanningText, readPlanDay } = await import("./planning.ts");
    store.clear();
    store.set("copibus.plan.20261208", JSON.stringify({ service: "999", start: null, end: null }));
    const link = "#/week?planning=20261207.202.0544.1115.0530.0531,20261208.203.0548.1757.0713.0753,20261209.RH,20261125.202.0544.1115,20261225.JF38&history=1";
    const r = importPlanningText(link, "20261221");
    expect(r).toMatchObject({ found: 4, saved: 4 });
    expect(readPlanDay("20261207")).toMatchObject({ service: "202", start: "05:44" });
    expect(readPlanDay("20261208")).toMatchObject({ service: "999" });
    expect(readPlanDay("20261209")).toMatchObject({ off: "RH" });
    expect(readPlanDay("20261225")).toMatchObject({ off: "JF38" });
    expect(JSON.parse(store.get("copibus.hours.20261207") ?? "{}")).toEqual({ work: "05:30", duty: "05:31" });
    expect(store.get("copibus.hours.20261208")).toBeUndefined();
  });
});
