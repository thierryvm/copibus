import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { DUTIES_KEY, combineDuties, parseStored, readUpdates } from "./data.ts";
import { DUTIES_UNDO_KEY, addToImport, readHistory, scanImpact, storeScannedVersion, undoLastScan, versionDifferences } from "./scanSave.ts";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  vi.stubGlobal("window", { localStorage: storage });
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

const v203 = (id: string, course = "65-10", extra: DutyVersion["entries"] = []): DutyVersion => ({
  id,
  service: "203",
  days: [1, 2, 4, 5],
  dayCode: "N3",
  entries: [
    { start: "05:58", kind: "HLP", place: "Banneux Dépôt", vehicle: null },
    { start: "06:23", kind: "COM", place: "Sprimont Fond Leval", vehicle: "505047", course },
    ...extra,
    { start: "17:57", kind: "end", place: "Banneux Dépôt", vehicle: null },
  ],
});
const file = (...versions: DutyVersion[]) => JSON.stringify({ format: "copibus-duties/1", versions });

describe("versionDifferences", () => {
  it("finds nothing between the same tasks, whatever the bus or the spelling of places", () => {
    const read: DutyVersion = { ...v203("203-NSA"), entries: v203("203-NSA").entries.map((e) => ({ ...e, vehicle: "999", place: e.place.toUpperCase() })) };
    expect(versionDifferences(v203("203-NSA"), read)).toEqual([]);
  });
  it("names a changed course, a missing task and an extra one", () => {
    const read = v203("203-NSA", "65-11", [{ start: "07:43", kind: "COM", place: "Sprimont", vehicle: null, course: "362-105" }]);
    const known = { ...v203("203-NSA"), entries: v203("203-NSA").entries.filter((e) => e.start !== "05:58") };
    const diffs = versionDifferences(known, read);
    expect(diffs).toHaveLength(3);
    expect(diffs.join(" ")).toMatch(/06:23 : course 65-10 connue, 65-11 lue/);
    expect(diffs.join(" ")).toMatch(/05:58 .* en plus/);
    expect(diffs.join(" ")).toMatch(/07:43 .* en plus/);
  });
});

describe("versionDifferences, edge cases", () => {
  it("keeps two tasks starting at the same minute", () => {
    const extra: DutyVersion["entries"] = [{ start: "06:23", kind: "HLP", place: "Sprimont", vehicle: null }];
    const known: DutyVersion = { ...v203("203-NSA"), entries: [...extra, ...v203("203-NSA").entries] };
    expect(versionDifferences(known, v203("203-NSA"))).toHaveLength(1);
  });
  it("ignores the short waits Mon planning adds, not a day that starts earlier", () => {
    const base = v203("203-NSA");
    const start = { start: "05:40", kind: "other", place: "Banneux Dépôt", vehicle: null } as const;
    const wait = { start: "07:16", kind: "break", place: "Liège, Gare des Guillemins", vehicle: null } as const;
    const known: DutyVersion = { ...base, entries: [start, ...base.entries] };
    expect(versionDifferences(known, { ...base, entries: [start, ...base.entries, wait] })).toEqual([]);
    expect(versionDifferences(known, { ...base, entries: [{ ...start, start: "05:30" }, ...base.entries] })).toEqual(["Prise de service : 05:40 connue, 05:30 lue."]);
  });
  it("sees a change of days even with the same tasks", () => {
    const read: DutyVersion = { ...v203("203-NSA"), days: [1, 2, 4] };
    expect(versionDifferences(v203("203-NSA"), read)[0]).toMatch(/^Jours/);
    expect(scanImpact(null, file(v203("203-NSA")), read).identical).toBe(false);
  });
});

describe("scanImpact", () => {
  it("says a reading identical to the catalogue has nothing to save", () => {
    const impact = scanImpact(null, file(v203("203-NSA")), v203("203-NSA"));
    expect(impact.identical).toBe(true);
    expect(impact.replaced).toEqual([]);
  });
  it("lists the gaps with the catalogue, which stays in use", () => {
    const impact = scanImpact(null, file(v203("203-NSA")), v203("203-NSA", "65-11"));
    expect(impact.identical).toBe(false);
    expect(impact.catalogue[0]?.differences).toHaveLength(1);
  });
  it("warns before replacing a version scanned earlier on the phone", () => {
    const impact = scanImpact(file(v203("203-X")), null, v203("203-NSA", "65-11"));
    expect(impact.replaced.map((c) => c.version.id)).toEqual(["203-X"]);
    expect(impact.replaced[0]?.differences).toHaveLength(1);
  });
});

describe("storeScannedVersion and undoLastScan", () => {
  it("puts back the earlier scan after a replacement", () => {
    const before = addToImport(null, v203("203-X"));
    window.localStorage.setItem(DUTIES_KEY, before);
    const result = storeScannedVersion(v203("203-NSA", "65-11"));
    expect(result.ok).toBe(true);
    expect(window.localStorage.getItem(DUTIES_KEY)).not.toBe(before);
    expect(undoLastScan()).toBe(before);
    expect(window.localStorage.getItem(DUTIES_KEY)).toBe(before);
    expect(window.localStorage.getItem(DUTIES_UNDO_KEY)).toBeNull();
    expect(undoLastScan()).toBeUndefined();
  });
  it("removes the file again when there was none before", () => {
    expect(storeScannedVersion(v203("203-NSA")).ok).toBe(true);
    expect(undoLastScan()).toBeNull();
    expect(window.localStorage.getItem(DUTIES_KEY)).toBeNull();
  });
  it("leaves nothing half-saved when the phone refuses to write the update list", () => {
    const before = addToImport(null, v203("203-NSA"));
    store.set(DUTIES_KEY, before);
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    window.localStorage.setItem = (k: string, val: string) => {
      if (k === "copibus.duties.updates") throw new Error("quota");
      setItem(k, val);
    };
    expect(storeScannedVersion(v203("203-NSA", "65-11"), { update: true, bundled: file(v203("203-NSA")) })).toEqual({ ok: false, reason: "refused" });
    expect(store.get(DUTIES_KEY)).toBe(before);
    expect(readUpdates()).toEqual([]);
  });
  it("never overwrites an unreadable file", () => {
    window.localStorage.setItem(DUTIES_KEY, "{broken");
    expect(storeScannedVersion(v203("203-NSA"))).toEqual({ ok: false, reason: "unreadable" });
    expect(window.localStorage.getItem(DUTIES_KEY)).toBe("{broken");
  });
});

describe("an update of the sheet", () => {
  it("wins over the catalogue, keeps the old version in the history, and can be undone", () => {
    const bundled = file(v203("203-NSA"));
    const read = v203("203-NSA", "65-11");
    expect(storeScannedVersion(read, { update: true, bundled }).ok).toBe(true);
    expect(readUpdates()).toEqual(["203-NSA"]);
    expect(readHistory().map((h) => [h.from, h.version.entries[1]?.course])).toEqual([["catalogue", "65-10"]]);
    const used = combineDuties(parseStored(store.get(DUTIES_KEY) ?? null), parseStored(bundled), readUpdates()).duties;
    expect(used.state === "ok" && used.versions.map((x) => x.entries[1]?.course)).toEqual(["65-11"]);
    expect(undoLastScan()).toBeNull();
    expect(readUpdates()).toEqual([]);
    expect(store.has(DUTIES_KEY)).toBe(false);
  });
  it("leaves the catalogue in use when the driver did not say it was an update", () => {
    const bundled = file(v203("203-NSA"));
    expect(storeScannedVersion(v203("203-NSA", "65-11"), { bundled }).ok).toBe(true);
    expect(readUpdates()).toEqual([]);
    const used = combineDuties(parseStored(store.get(DUTIES_KEY) ?? null), parseStored(bundled), readUpdates()).duties;
    expect(used.state === "ok" && used.versions.map((x) => x.entries[1]?.course)).toEqual(["65-10"]);
  });
});
