import { afterEach, describe, expect, it, vi } from "vitest";
import type { DutyEntry, LatLon } from "@copibus/core";
import { PEEK_MS, backToGuidance, regainsCourse, type PeekFix } from "./drivePeek.ts";
import { RESUME_AGAIN_MS, RESUME_MS, markResumed, noteProgress, rememberDrive, resumesAlone, savedProgress, wasDriving } from "./driveSession.ts";

const out: LatLon[] = [[50.5, 5.7], [50.55, 5.7], [50.6, 5.7]];
const back = [...out].reverse();
/** A bus on the way north, unless told otherwise. */
const bus = (lat: number, lon = 5.7, speed: number | null = 10, heading: number | null = 0): PeekFix => ({ pos: [lat, lon], speed, heading });

describe("« Suivant » touched by mistake", () => {
  it("comes back alone when the bus keeps driving the step under way", () => {
    expect(backToGuidance(bus(50.53), out, PEEK_MS)).toBe(true);
  });
  it("leaves the driver his choice in every other case", () => {
    expect(backToGuidance(bus(50.53), out, PEEK_MS - 1)).toBe(false);
    expect(backToGuidance(bus(50.53, 5.7, 0), out, PEEK_MS)).toBe(false);
    expect(backToGuidance(bus(50.53, 5.7, null), out, PEEK_MS)).toBe(false);
    expect(backToGuidance(bus(50.53, 5.7, 10, null), out, PEEK_MS)).toBe(false);
    // Elsewhere, or at the end of the line.
    expect(backToGuidance(bus(50.53, 5.75), out, PEEK_MS)).toBe(false);
    expect(backToGuidance(bus(50.5995), out, PEEK_MS)).toBe(false);
  });
  it("never takes the way back over the same road for the course just finished", () => {
    expect(backToGuidance(bus(50.53, 5.7, 10, 180), out, PEEK_MS)).toBe(false);
    expect(backToGuidance(bus(50.53, 5.7, 10, 180), back, PEEK_MS)).toBe(true);
  });
});

describe("a late course left for a diversion", () => {
  const leftAt = 3000;
  it("goes on once the bus is back on the line, further along", () => {
    expect(regainsCourse(bus(50.54), out, leftAt, null)).toBe(true);
    expect(regainsCourse(bus(50.54), out, leftAt, back)).toBe(true);
  });
  it("stays given up when the bus is behind, elsewhere, turned round, arrived, or on the next step's road", () => {
    expect(regainsCourse(bus(50.51), out, leftAt, null)).toBe(false);
    expect(regainsCourse(bus(50.54, 5.75), out, leftAt, null)).toBe(false);
    expect(regainsCourse(bus(50.54, 5.7, 10, 180), out, leftAt, null)).toBe(false);
    expect(regainsCourse(bus(50.5995), out, leftAt, null)).toBe(false);
    expect(regainsCourse(bus(50.54), out, leftAt, out)).toBe(false);
  });
});

describe("a drive cut by a reload", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("is offered again for the same service, until it is over or left on purpose", () => {
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
    const entries = [{ start: "06:23" }, { start: "19:35" }] as unknown as DutyEntry[];
    const at = (h: number) => new Date(2026, 11, 22, h, 0).getTime();
    expect(wasDriving("202-NV0", "20261222", entries, at(8))).toBe(false);
    rememberDrive({ ymd: "20261222", version: "202-NV0" });
    expect(wasDriving("202-NV0", "20261222", entries, at(8))).toBe(true);
    expect(wasDriving("201-NV0", "20261222", entries, at(8))).toBe(false);
    expect(wasDriving("202-NV0", "20261223", entries, at(8))).toBe(false);
    expect(wasDriving("202-NV0", "20261222", entries, at(21))).toBe(false);
    rememberDrive(null);
    expect(wasDriving("202-NV0", "20261222", entries, at(8))).toBe(false);
  });
  it("comes back alone after a call, where it was, but never in a loop nor after a long break", () => {
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
    const t = new Date(2026, 11, 22, 13, 25).getTime();
    const progress = { done: 3, course: { step: 2, along: 9500, time: t } };
    noteProgress("20261222", "203-NV0", progress, t);
    expect(m.size).toBe(0);
    rememberDrive({ ymd: "20261222", version: "203-NV0" });
    expect(resumesAlone(t)).toBe(false);
    expect(savedProgress("20261222", "203-NV0")).toBeNull();
    noteProgress("20261222", "201-NV0", progress, t);
    expect(resumesAlone(t)).toBe(false);
    noteProgress("20261222", "203-NV0", progress, t);
    expect(savedProgress("20261222", "203-NV0")).toEqual(progress);
    expect(savedProgress("20261223", "203-NV0")).toBeNull();
    expect(resumesAlone(t + RESUME_MS)).toBe(true);
    expect(resumesAlone(t + RESUME_MS + 1)).toBe(false);
    markResumed(t + 1000);
    expect(resumesAlone(t + 2000)).toBe(false);
    expect(resumesAlone(t + 1001 + RESUME_AGAIN_MS)).toBe(true);
    rememberDrive(null);
    expect(resumesAlone(t)).toBe(false);
  });
});
