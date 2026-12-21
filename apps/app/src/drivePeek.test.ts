import { afterEach, describe, expect, it, vi } from "vitest";
import type { DutyEntry, LatLon } from "@copibus/core";
import { PEEK_MS, backToCourse } from "./drivePeek.ts";
import { rememberDrive, wasDriving } from "./driveSession.ts";

const out: LatLon[] = [[50.5, 5.7], [50.55, 5.7], [50.6, 5.7]];
const other: LatLon[] = [[50.6, 5.7], [50.6, 5.8]];
const bus = (lat: number, lon = 5.7, speed: number | null = 10) => ({ pos: [lat, lon] as LatLon, speed });

describe("« Suivant » touched by mistake", () => {
  it("comes back alone when the bus keeps driving the course left", () => {
    expect(backToCourse(bus(50.53), out, null, PEEK_MS)).toBe(true);
    expect(backToCourse(bus(50.53), out, other, PEEK_MS)).toBe(true);
  });
  it("leaves the driver his choice in every other case", () => {
    expect(backToCourse(bus(50.53), out, null, PEEK_MS - 1)).toBe(false);
    expect(backToCourse(bus(50.53, 5.7, 0), out, null, PEEK_MS)).toBe(false);
    expect(backToCourse(bus(50.53, 5.7, null), out, null, PEEK_MS)).toBe(false);
    // Elsewhere, at the end of the line, or on streets both courses use.
    expect(backToCourse(bus(50.53, 5.75), out, null, PEEK_MS)).toBe(false);
    expect(backToCourse(bus(50.5995), out, null, PEEK_MS)).toBe(false);
    expect(backToCourse(bus(50.53), out, [...out].reverse(), PEEK_MS)).toBe(false);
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
});
