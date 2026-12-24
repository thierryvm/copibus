import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BANNEUX_DEPOT, depotVisits, driveSteps, findCourseTrip, parseDutyFile, parseLinePackage } from "@copibus/core";
import shipped from "../public/data/duties.json";
import { courseLeg } from "./courseLeg.ts";
import { restLine } from "./driveBrief.ts";

/** The 202 of the school holidays, 24/12: 64-2, then 64-3 from the Guillemins at 07:45. */
const YMD = "20261224";
const NOTE = "Pont très étroit.";
const FRONT = "Girouette 407, Aywaille Gare via Banneux";
const dir = join(__dirname, "../public/data/lines");
const packages = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => parseLinePackage(JSON.parse(readFileSync(join(dir, f), "utf8"))));
const entries = parseDutyFile(shipped).find((v) => v.id === "202-NV0")?.entries ?? [];
const legs = entries.flatMap((e) => {
  if (e.kind !== "COM" || e.course === undefined) return [];
  const m = findCourseTrip(packages, e.course, YMD, Number(e.start.slice(0, 2)) * 3600 + Number(e.start.slice(3, 5)) * 60);
  return m.status === "found" ? [courseLeg(e.course, m, { note: NOTE, front: FRONT })] : [];
});
const steps = driveSteps(legs, { stop: BANNEUX_DEPOT, visits: depotVisits(entries, BANNEUX_DEPOT) });
const course = steps.findIndex((s) => s.kind === "course" && s.leg.course === "64-3");
const still = { before: false, waiting: false, nowSec: undefined };
const lineOf = (i: number, state: Parameters<typeof restLine>[2] = still): string | null => {
  const step = steps[i];
  if (!step) throw new Error(`no step ${i}`);
  return restLine(step, steps[i + 1], state);
};

describe("Ève's line on the screen of a stopped bus", () => {
  it("leaves out what already stands in large type, and keeps the sheet's warning", () => {
    expect(lineOf(course)).toBe(`Course 64-3. ${FRONT}. ${NOTE}`);
  });

  it("keeps every U-turn of a school run", () => {
    const step = steps[course];
    if (step?.kind !== "course") throw new Error("64-3 missing");
    const turnarounds = [{ along: 100, after: "PRAYON Eglise" }, { along: 900, after: "FRAIPONT Gare" }] as unknown as NonNullable<typeof step.leg.turnarounds>;
    expect(restLine({ ...step, leg: { ...step.leg, turnarounds } }, undefined, still)).toContain("Attention, 2 demi-tours sur ce parcours : après Prayon, Église et après Fraipont, Gare.");
  });

  it("tells the change of quai and what is left of the pause", () => {
    const at = 7 * 3600 + 35 * 60;
    expect(lineOf(course - 1, { before: false, waiting: true, nowSec: at })).toBe("Dépose au quai C, puis va au quai D. Il te reste 10 minutes de pause : le temps d'un café.");
    expect(lineOf(course - 1)).toMatch(/^Dépose au quai C, puis va au quai D\. Pause prévue de \d+ minutes/);
  });

  it("gives the time the bus leaves the depot only while the big time is another one", () => {
    expect(steps[0]?.kind).toBe("depot");
    expect(lineOf(0, { ...still, before: true })).toBe("Va chercher ton bus, puis descends à vide jusqu'à Banneux, Église. Départ du dépôt à 06:33.");
    expect(lineOf(0)).toBe("Va chercher ton bus, puis descends à vide jusqu'à Banneux, Église.");
  });
});
