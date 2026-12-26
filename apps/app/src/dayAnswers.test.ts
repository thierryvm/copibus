import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { askedDay, dayAnswer, dayLabel, dayPauses } from "./dayAnswers.ts";
import type { Network } from "./data.ts";

const read = (name: string): unknown => JSON.parse(readFileSync(new URL(`../public/data/${name}`, import.meta.url), "utf8"));
const file = read("duties.json") as DutyVersion[] | { versions: DutyVersion[] };
const versions = Array.isArray(file) ? file : file.versions;
const sunday = versions.find((v) => v.id === "201-NT7");
const TODAY = "20261226";
const offline: Network = { state: "loading" };

const store = new Map<string, string>();
const localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) };
beforeEach(() => vi.stubGlobal("window", { localStorage }));
afterEach(() => {
  store.clear();
  vi.unstubAllGlobals();
});

const clock = (t: string) => Number(t.slice(0, 2)) * 3600 + Number(t.slice(3)) * 60;

describe("the pauses of a day", () => {
  const entries = sunday?.entries ?? [];
  const arrivals: Record<string, string> = { "64-2": "09:25", "65-1": "10:36", "65-6": "11:50", "64-5": "12:41", "64-8": "13:55", "65-7": "15:13", "65-16": "19:25", "64-15": "20:10" };
  const legs = entries.flatMap((e, entry) => (e.course ? [{ entry, stops: [{ arrival: clock(arrivals[e.course] ?? "00:00") }] }] : []));

  it("counts the split and the real pauses, not a two-minute turnaround", () => {
    const { pauses, sure } = dayPauses(entries, legs);
    expect(sure).toBe(true);
    expect(pauses.filter((p) => p.split)).toEqual([{ from: clock("15:33"), to: clock("17:47"), split: true, empty: false }]);
    expect(pauses.filter((p) => !p.split).map((p) => (p.to - p.from) / 60)).toEqual([15, 10, 28, 18, 5]);
  });
  it("admits an arrival it does not know", () => {
    expect(dayPauses(entries, legs.slice(1)).sure).toBe(false);
  });
});

describe("the day asked about", () => {
  it("is the one named, else the next with that service, else the next working day", () => {
    store.set("copibus.service.20261227", "201");
    store.set("copibus.service.20261228", "202");
    const none = { ymd: null, service: null };
    expect(askedDay(versions, TODAY, { ymd: "20261230", service: null }, true)).toBe("20261230");
    expect(askedDay(versions, TODAY, none, true)).toBe("20261227");
    expect(askedDay(versions, TODAY, { ymd: null, service: "202" }, true)).toBe("20261228");
    expect(dayLabel("20261227", TODAY)).toBe("Demain");
    expect(dayLabel("20261228", TODAY)).toBe("Lundi 28 décembre");
  });
  it("never invents a sheet, a planning or an hour", () => {
    expect(dayAnswer("break", versions, offline, TODAY, "20261227", "299")).toContain("je n'ai pas la feuille");
    expect(dayAnswer("break", versions, offline, TODAY, "20261227", null)).toContain("je ne sais pas si tu travailles");
    expect(dayAnswer("break", versions, offline, TODAY, "20261227", "201")).toContain("Je n'arrive pas à charger");
  });
});
