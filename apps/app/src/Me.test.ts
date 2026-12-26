import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparedDays } from "./Me.tsx";
import { readFlag, writeFlag } from "./settings.ts";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  vi.stubGlobal("window", { localStorage: storage });
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

describe("preparedDays", () => {
  it("lists prepared days by date, ignoring other keys and broken records", () => {
    store.set("copibus.prepared.v2.20261214:201:201-NSA", JSON.stringify({ complete: true, probes: [] }));
    store.set("copibus.prepared.v2.20261213:201:201-NT7", JSON.stringify({ complete: false, probes: [] }));
    store.set("copibus.prepared.v2.20261215:203:203-NSA", "oops");
    store.set("copibus.tab", "today");
    expect(preparedDays([...store.keys()])).toEqual([
      { ymd: "20261213", service: "201", versionId: "201-NT7", complete: false },
      { ymd: "20261214", service: "201", versionId: "201-NSA", complete: true },
    ]);
  });
});

describe("settings flags", () => {
  it("are off by default and remembered", () => {
    expect(readFlag("copibus.drive.night")).toBe(false);
    writeFlag("copibus.drive.night", true);
    expect(readFlag("copibus.drive.night")).toBe(true);
  });

  it("prepare the day by themselves unless the driver turns it off", () => {
    expect(readFlag("copibus.prepare.auto")).toBe(true);
    writeFlag("copibus.prepare.auto", false);
    expect(readFlag("copibus.prepare.auto")).toBe(false);
  });
});

describe("depot list", () => {
  it("lets the driver choose only the depots Copibus can drive from", async () => {
    const { DEPOT_LIST } = await import("./depots.ts");
    const { DEPOTS } = await import("@copibus/core");
    expect(DEPOT_LIST.map((d) => d.id)).toEqual([...DEPOTS]);
    expect(DEPOT_LIST.filter((d) => d.ready).map((d) => d.id)).toEqual(["Banneux", "Sprimont"]);
    expect(DEPOT_LIST.map((d) => d.name)).toContain("Flémalle");
  });
});
