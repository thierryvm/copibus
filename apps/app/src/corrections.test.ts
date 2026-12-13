import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DutyEntry } from "@copibus/core";
import { allCorrections, applyCorrections, correctionsCsv, readCorrections, saveCorrection } from "./corrections.ts";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  vi.stubGlobal("window", { localStorage: storage, dispatchEvent: () => true });
});
afterEach(() => vi.unstubAllGlobals());

const entries: DutyEntry[] = [
  { start: "07:21", kind: "HLP", place: "Banneux Dépôt", vehicle: "505045" },
  { start: "16:10", kind: "COM", place: "Aywaille Gare", vehicle: "505045", line: "465", course: "465-247", film: "644", via: "La Reffe", note: "Correspondance 388" },
];
const NOW = new Date("2026-12-13T21:50:00Z");

describe("driver corrections", () => {
  it("replaces the film (and its old route mention) and puts platform and note first", () => {
    expect(saveCorrection("205-NSA", 1, "16:10", { film: "641", platform: "2", note: "cour par la rue Haftay" }, NOW)).toBe(true);
    const fixes = readCorrections("205-NSA", entries);
    const [hlp, course] = applyCorrections(entries, fixes);
    expect(hlp).toBe(entries[0]);
    expect(course).toMatchObject({ film: "641", note: "Quai sur place : 2. cour par la rue Haftay. Correspondance 388" });
    expect(course && "via" in course).toBe(false);
    // The sheet itself is untouched: undo brings it back.
    expect(entries[1]?.film).toBe("644");
  });

  it("ignores a correction whose step moved to another time, and can be undone", () => {
    saveCorrection("205-NSA", 1, "16:10", { film: "641" }, NOW);
    const [hlp, course] = entries;
    if (!hlp || !course) throw new Error("fixture");
    expect(readCorrections("205-NSA", [hlp, { ...course, start: "16:12" }]).size).toBe(0);
    saveCorrection("205-NSA", 1, "16:10", null, NOW);
    expect(readCorrections("205-NSA", entries).size).toBe(0);
  });

  it("does not keep an empty correction", () => {
    saveCorrection("205-NSA", 1, "16:10", { film: undefined, platform: "  ", note: "" }, NOW);
    expect(allCorrections()).toEqual([]);
  });

  it("exports every correction as a spreadsheet", () => {
    saveCorrection("205-NSA", 1, "16:10", { film: "641", note: "ok; vu" }, NOW);
    expect(correctionsCsv(allCorrections())).toBe(
      'version;étape;heure;girouette;quai;note;corrigé le\n205-NSA;2;16:10;641;;"ok; vu";2026-12-13T21:50:00.000Z\n',
    );
  });
});
