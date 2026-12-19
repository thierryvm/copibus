import { describe, expect, it } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { addToImport, failureMessage, routePlanningReading } from "./Scanner.tsx";

const version = (id: string, days: DutyVersion["days"]): DutyVersion => ({
  id,
  service: "205",
  days,
  dayCode: "N3",
  entries: [
    { start: "06:43", kind: "HLP", place: "Banneux.Dépôt", vehicle: null },
    { start: "13:44", kind: "end", place: "Banneux.Dépôt", vehicle: null },
  ],
});

describe("addToImport", () => {
  it("replaces a version that would clash, not only one with the same id", () => {
    const first = addToImport(null, version("205-OLD", [1, 2, 4, 5]));
    const next = JSON.parse(addToImport(first, version("205-NSA", [1, 2, 4, 5]))) as { versions: DutyVersion[] };
    expect(next.versions.map((v) => v.id)).toEqual(["205-NSA"]);
  });
  it("keeps versions for other days", () => {
    const first = addToImport(null, version("205-NS3", [3]));
    const next = JSON.parse(addToImport(first, version("205-NSA", [1, 2, 4, 5]))) as { versions: DutyVersion[] };
    expect(next.versions.map((v) => v.id).sort()).toEqual(["205-NS3", "205-NSA"]);
  });
  it("refuses to overwrite an unreadable file", () => {
    expect(() => addToImport("{broken", version("205-NSA", [1]))).toThrow();
  });
});

describe("failureMessage", () => {
  it("never blames the photos when the engine does not start", () => {
    for (const engine of ["start", "blocked", "offline", "slow"] as const) {
      for (const mode of ["planning", "farde"] as const) {
        expect(failureMessage({ engine, total: 1 }, mode)).not.toMatch(/moins de photos|petits paquets/);
      }
    }
  });
  it("names the binder page that failed among several", () => {
    expect(failureMessage({ engine: "read", picture: 3, total: 7 }, "farde")).toContain("photo 3 sur 7");
    expect(failureMessage({ engine: "read", picture: 1, total: 1 }, "planning")).not.toContain("paquets");
  });
});

// The week list of "Mon planning" as the OCR returns it (invented week): it holds
// times too, which the day reader used to take for tasks.
const WEEK_LIST = `MON PLANNING

lundi 4

janvier

999

06:00 - -— 14:00

mardi 5

janvier

| RH

mercredi 6

janvier

998

12:10 — 19:55
`;

// One day of "Mon planning" opened on a service: the task list, no weekday name.
const DAY_DETAIL = `MON PLANNING
LISTE DES TÂCHES
999 XX
05:00 © Villeneuve Dépôt
Type
COM
05:15 O0 Villeneuve.Place
Type
COM
13:00 Villeneuve.Dépôt
Fin de service
`;

describe("routePlanningReading", () => {
  it("loads a week list as the planning, from either tab", () => {
    for (const mode of ["week", "planning"] as const) {
      const got = routePlanningReading([WEEK_LIST], mode, "20270102");
      expect(got.name).toBe("week");
      if (got.name !== "week") continue;
      expect(got.how).toBe(mode === "week" ? "read" : "detected");
      expect(got.days.map((d) => d.ymd)).toEqual(["20270104", "20270105", "20270106"]);
    }
  });

  it("keeps a day's task list for the service review", () => {
    expect(routePlanningReading([DAY_DETAIL], "planning", "20270102").name).toBe("review");
    expect(routePlanningReading([DAY_DETAIL], "week", "20270102").name).toBe("review");
  });

  it("says when nothing was recognised", () => {
    expect(routePlanningReading(["photo floue"], "week", "20270102").name).toBe("failed");
  });
});
