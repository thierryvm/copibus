import { beforeEach, describe, expect, it, vi } from "vitest";
import { noteProgress, rememberDrive } from "./driveSession.ts";
import { dayStillPicked, serviceDay } from "./serviceDay.ts";

const store = new Map<string, string>();
const localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
vi.stubGlobal("localStorage", localStorage);
vi.stubGlobal("window", { localStorage });

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const plan = (ymd: string, start: string, end: string) => store.set(`copibus.plan.${ymd}`, JSON.stringify({ service: "203", start, end }));

beforeEach(() => store.clear());

describe("serviceDay", () => {
  it("moves to the new day at midnight once the service is over (seen on 2026-12-23 at 00:06)", () => {
    plan("20261222", "12:10", "19:55");
    expect(serviceDay(at(22, 23, 59))).toBe("20261222");
    expect(serviceDay(at(23, 0, 0))).toBe("20261223");
    expect(serviceDay(at(23, 0, 6))).toBe("20261223");
  });

  it("moves at midnight without any planning, over a new year too", () => {
    expect(serviceDay(at(23, 0, 6))).toBe("20261223");
    expect(serviceDay(new Date(2027, 0, 1, 0, 1))).toBe("20270101");
  });

  it.each(["00:40", "24:40"])("keeps a service ending at %s, and an hour for a late bus", (end) => {
    plan("20261222", "16:00", end);
    expect(serviceDay(at(23, 0, 6))).toBe("20261222");
    expect(serviceDay(at(23, 1, 39))).toBe("20261222");
    expect(serviceDay(at(23, 1, 40))).toBe("20261223");
  });

  it("keeps yesterday while its drive is under way, and lets go when it is closed or forgotten", () => {
    rememberDrive({ ymd: "20261222", version: "v" });
    noteProgress("20261222", "v", { done: 0, course: null }, at(23, 0, 5).getTime());
    expect(serviceDay(at(23, 0, 6))).toBe("20261222");
    expect(serviceDay(at(23, 0, 36))).toBe("20261223");
    rememberDrive(null);
    expect(serviceDay(at(23, 0, 6))).toBe("20261223");
  });
});

describe("dayStillPicked", () => {
  it("drops a past day picked before midnight, keeps a day ahead and any pick of today", () => {
    expect(dayStillPicked({ ymd: "20261222", on: "20261222" }, "20261223")).toBeNull();
    expect(dayStillPicked({ ymd: "20261224", on: "20261222" }, "20261223")).toBe("20261224");
    expect(dayStillPicked({ ymd: "20261221", on: "20261223" }, "20261223")).toBe("20261221");
    expect(dayStillPicked({ ymd: null, on: "20261222" }, "20261223")).toBeNull();
  });
});
