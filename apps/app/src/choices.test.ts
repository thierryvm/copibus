import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DayCodeResult, DutyVersion } from "@copibus/core";
import { NO_SERVICE, SERVICE_KEY_PREFIX, VERSION_KEY_PREFIX, saveDayService, saveDayVersion, savedOrPlannedService } from "./data.ts";
import { pickResult } from "./ServiceCard.tsx";

const v = (id: string, days: DutyVersion["days"], dayCode: DutyVersion["dayCode"], date?: string): DutyVersion => ({
  id,
  service: id.split("-")[0] ?? "",
  days,
  dayCode,
  entries: [],
  ...(date ? { date } : {}),
});
const versions = [v("201-NSA", [1, 2, 4, 5], "N3"), v("201-NT7", [7], "DI"), v("207-NSA", [1, 2, 4, 5], "N3"), v("203-X", [1], "N3", "20261214")];
const sunday: DayCodeResult = { status: "known", code: "DI", special: false };

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, val: string) => void store.set(k, val),
      removeItem: (k: string) => void store.delete(k),
    },
    dispatchEvent: () => true,
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("day choices", () => {
  it("lets the driver say no service even on a planned day", () => {
    const services = ["201", "203", "207"];
    expect(savedOrPlannedService(versions, services, "20261214")).toBe("203");
    saveDayService("20261214", null);
    expect(window.localStorage.getItem(SERVICE_KEY_PREFIX + "20261214")).toBe(NO_SERVICE);
    expect(savedOrPlannedService(versions, services, "20261214")).toBeNull();
  });
  it("keeps a forced version when the same service is picked again, drops it on a new one", () => {
    saveDayService("20261213", "201");
    saveDayVersion("20261213", "201-NT7");
    saveDayService("20261213", "201");
    expect(window.localStorage.getItem(VERSION_KEY_PREFIX + "20261213")).toBe("201-NT7");
    saveDayService("20261213", "207");
    expect(window.localStorage.getItem(VERSION_KEY_PREFIX + "20261213")).toBeNull();
  });
});

describe("pickResult", () => {
  it("finds the Sunday 201", () => {
    expect(pickResult(versions, "201", "20261213", sunday, null).ok).toBe(true);
  });
  it("says the Sunday 207 is missing, never stands in another version", () => {
    const r = pickResult(versions, "207", "20261213", sunday, null);
    expect(r.ok).toBe(false);
    expect(r.title).toBe("Version pas encore connue");
  });
  it("does not resolve a weekday alone while the TEC day type is unknown", () => {
    expect(pickResult(versions, "201", "20261214", null, null).title).toBe("Type de jour inconnu");
    expect(pickResult(versions, "201", "20261214", { status: "unknown", reason: "conflict" }, null).ok).toBe(false);
  });
  it("describes the forced version", () => {
    const forced = versions[1] ?? null;
    expect(pickResult(versions, "201", "20261214", null, forced).title).toBe("Version forcée : dimanche");
  });
});
