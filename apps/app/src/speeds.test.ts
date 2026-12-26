import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodePolyline, lineLength, parseLinePackage, type LatLon } from "@copibus/core";
import index from "../public/data/index.json";
import deadheads from "../public/data/deadheads.json";
import speedsFile from "../public/data/speeds.json";
import { isBackedUp } from "./backupSnapshot.ts";
import { SPEED_FIX_PREFIX, parseSpeedFix, parseSpeeds, readSpeedFixes, removeSpeedFix, reportSpeed, saveSpeedFix } from "./speeds.ts";

const files = import.meta.glob("../public/data/lines/*.json", { eager: true, import: "default" });

describe("shipped speed limits", () => {
  const speeds = parseSpeeds(speedsFile);

  it("cover every course and every empty run, within its length", () => {
    for (const line of index.lines) {
      const pkg = parseLinePackage(files[`../public/data/${line.file}`]);
      pkg.patterns.forEach((p, i) => {
        const rows = speeds.get(`${line.route_id}:${i}`);
        expect(rows?.[0]?.from, `${line.short_name}:${i}`).toBe(0);
        expect(rows?.at(-1)?.from ?? Infinity).toBeLessThan(lineLength(decodePolyline(p.shape)) + 5);
      });
    }
    for (const key of Object.keys(deadheads.deadheads)) expect(speeds.has(key), key).toBe(true);
  });

  it("hold only limits that exist on Belgian signs", () => {
    const seen = new Set([...speeds.values()].flatMap((rows) => rows.map((r) => r.kmh)));
    for (const v of seen) expect([null, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 120]).toContain(v);
  });
});

describe("speed corrections on the phone", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() {
          return store.size;
        },
      },
      dispatchEvent: () => true,
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  const path: LatLon[] = [[50.53, 5.73], [50.54, 5.73]];

  it("keeps a report, then the chosen limit, then forgets it", () => {
    const fix = reportSpeed(path, "Ligne 64, après Louveigné Tilleul", 90, 1000);
    expect(fix && readSpeedFixes()).toEqual([fix]);
    if (!fix) return;
    expect(saveSpeedFix({ ...fix, kmh: 70 })).toBe(true);
    expect(readSpeedFixes()[0]).toMatchObject({ kmh: 70, was: 90, place: "Ligne 64, après Louveigné Tilleul" });
    removeSpeedFix(fix.id);
    expect(readSpeedFixes()).toEqual([]);
  });

  it("goes with the account backup, and drops a damaged entry", () => {
    expect(isBackedUp(`${SPEED_FIX_PREFIX}abc`)).toBe(true);
    expect(parseSpeedFix("a", "{")).toBeNull();
    expect(parseSpeedFix("a", JSON.stringify({ path: "??", at: 1 }))).toBeNull();
    expect(parseSpeedFix("a", JSON.stringify({ path: "_p~iF~ps|U_ulLnnqC", at: 1, kmh: 37 }))?.kmh ?? null).toBeNull();
  });
});
