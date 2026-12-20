import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { foldLine, planningIcs } from "./calendarExport.ts";
import { applyPlanning, parsePlanning } from "./planning.ts";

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

const now = new Date("2026-12-19T14:00:00Z");

describe("planning as a calendar file", () => {
  it("writes each planned service with the planning hours, in Brussels time", () => {
    applyPlanning(parsePlanning("20261220.201.0824.2020,20261221.RH,20261222.203.0548.1757"));
    const { ics, events } = planningIcs([...store.keys()], "20261219", now);
    expect(events).toBe(2);
    expect(ics).toContain("SUMMARY:Service 201\r\n");
    expect(ics).toContain("DTSTART;TZID=Europe/Brussels:20261220T082400\r\n");
    expect(ics).toContain("DTEND;TZID=Europe/Brussels:20261220T202000\r\n");
    expect(ics).toContain("DTSTART;TZID=Europe/Brussels:20261222T054800\r\n");
    expect(ics).toContain("UID:copibus-20261222@copibus.vercel.app\r\n");
    expect(ics).toContain("BEGIN:VTIMEZONE\r\n");
    // A day without service stays out of the calendar.
    expect(ics).not.toContain("20261221");
    expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
  });

  it("leaves out days before the first one asked", () => {
    applyPlanning(parsePlanning("20261215.202.0623.1935,20261220.201.0824.2020"));
    const { ics, events } = planningIcs([...store.keys()], "20261219", now);
    expect(events).toBe(1);
    expect(ics).not.toContain("20261215");
  });

  it("guesses no hour: a service without hours is an all-day event", () => {
    applyPlanning(parsePlanning("20261223.205"));
    const { ics } = planningIcs([...store.keys()], "20261219", now);
    expect(ics).toContain("DTSTART;VALUE=DATE:20261223\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20261224\r\n");
    expect(ics).toContain("heures inconnues");
  });

  it("ends a service that runs past midnight on the next day", () => {
    applyPlanning(parsePlanning("20261231.207.1600.0110"));
    const { ics } = planningIcs([...store.keys()], "20261219", now);
    expect(ics).toContain("DTEND;TZID=Europe/Brussels:20270101T011000\r\n");
  });

  it("finds the planning without listing the storage", () => {
    applyPlanning(parsePlanning("20261221.202.0623.1935"));
    expect(planningIcs([], "20261219", now).events).toBe(1);
  });

  it("adds a service chosen in Copibus without a planning, as an all-day event", () => {
    store.set("copibus.service.20261224", "203");
    const { ics, events } = planningIcs([], "20261219", now);
    expect(events).toBe(1);
    expect(ics).toContain("SUMMARY:Service 203\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20261224\r\n");
  });

  it("lets a day without service in the planning win over an older choice", () => {
    applyPlanning(parsePlanning("20261225.RH"));
    store.set("copibus.service.20261225", "201");
    expect(planningIcs([], "20261219", now).events).toBe(0);
  });

  it("says when there is nothing to add", () => {
    expect(planningIcs([], "20261219", now).events).toBe(0);
  });

  it("folds long lines at 75 octets", () => {
    const folded = foldLine("DESCRIPTION:" + "é".repeat(80));
    for (const part of folded.split("\r\n")) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.split("\r\n").slice(1).every((p) => p.startsWith(" "))).toBe(true);
  });
});
