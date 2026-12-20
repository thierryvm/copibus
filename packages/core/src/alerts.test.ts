import { describe, expect, it } from "vitest";
import {
  alertWorthSaying,
  alertCourseSentence,
  alertLabel,
  alertsForCourse,
  alertsForRoutes,
  detourEnterSentence,
  detourZoneAt,
  detourZones,
  parseGtfsRtAlerts,
  parseRoutesQuery,
} from "./alerts.ts";

// Shaped like the TEC GTFS-RT alert feed served as JSON by Belgian Mobility (19/12/2026).
const FEED = {
  header: { gtfsRealtimeVersion: "1.0", timestamp: 1797690385 },
  entity: [
    {
      id: "rs:tec:sprimont",
      alert: {
        activePeriod: [{ start: 1763654400, end: 7258114800 }],
        informedEntity: [
          { routeType: 3, directionId: 0, agencyId: "tec", routeId: "gr:tec:L0727-23616", stopId: "gs:tec:LSphote2" },
          { routeType: 3, directionId: 0, agencyId: "tec", routeId: "gr:tec:L0065-24185", stopId: "gs:tec:LSphote1" },
          { routeType: 3, directionId: 0, agencyId: "tec", routeId: "gr:tec:L0065-24185", stopId: "gs:tec:LSphote2" },
        ],
        cause: 10,
        effect: 9,
        url: { translation: [{ language: "fr", text: "https://letec.be/Traffic/Detail/x" }] },
        headerText: { translation: [{ language: "fr", text: "Sprimont | Travaux | Lignes 65 - 727 " }] },
        descriptionText: {
          translation: [{ language: "fr", text: "En raison de travaux entrepris rue de l'Hôtel de Ville, les autobus sont déviés dans les deux sens de circulation.\n\n" }],
        },
      },
    },
    {
      id: "rs:tec:trooz",
      alert: {
        activePeriod: [{ start: 1745791260, end: 7258114800 }],
        informedEntity: [{ routeType: 3, directionId: 0, agencyId: "tec", routeId: "gr:tec:L0389-24121" }],
        cause: 10,
        effect: 9,
        headerText: { translation: [{ language: "fr", text: "Trooz | Changement de Signalisation | Lignes 27 et 389" }] },
        descriptionText: { translation: [{ language: "fr", text: "Les autobus sont déviés uniquement en direction de Trooz." }] },
      },
    },
    {
      id: "rs:tec:cancel",
      alert: {
        activePeriod: [{ start: 1797634800, end: 1797721199 }],
        informedEntity: [
          {
            routeType: 3,
            agencyId: "tec",
            routeId: "gr:tec:L0064-24183",
            trip: { tripId: "gt:tec:T1", startTime: "10:02:00", startDate: "20261219", scheduleRelationship: 3, routeId: "L0064-24183" },
          },
        ],
        cause: 2,
        effect: 1,
        headerText: { translation: [{ language: "fr", text: "Annulations" }] },
        descriptionText: { translation: [{ language: "fr", text: "Perturbation : Annulation voyage 3 - ligne 64" }] },
      },
    },
    { id: "rs:tec:agency-only", alert: { informedEntity: [{ agencyId: "tec" }], effect: 7 } },
    { id: 42, alert: {} },
  ],
};

function at<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new Error(`no item ${i}`);
  return x;
}

const DAY = Date.UTC(2026, 11, 19, 8);
const course65 = {
  routeId: "gr:tec:L0065-24185",
  ymd: "20261219",
  stopIds: ["gs:tec:A", "gs:tec:B", "gs:tec:LSphote1", "gs:tec:C", "gs:tec:D"],
  fromMs: DAY,
  toMs: DAY + 3_600_000,
};

describe("parseGtfsRtAlerts", () => {
  const feed = parseGtfsRtAlerts(FEED);
  it("keeps notices that name a line, a stop or a trip", () => {
    expect(feed.alerts.map((a) => a.id)).toEqual(["rs:tec:sprimont", "rs:tec:trooz", "rs:tec:cancel"]);
    expect(feed.at).toBe("2026-12-19T14:26:25.000Z");
  });
  it("reads stops with their line, and lines named only with stops are not whole-line notices", () => {
    const s = at(feed.alerts, 0);
    expect(s.routes).toEqual([]);
    expect(s.stops).toHaveLength(3);
    expect(s.effect).toBe("stop-moved");
    expect(s.cause).toBe("travaux");
    expect(s.description.endsWith("circulation.")).toBe(true);
    expect(s.periods[0]).toEqual({ start: 1763654400000 });
  });
  it("reads trip notices with their date and line", () => {
    const c = at(feed.alerts, 2);
    expect(c.trips).toEqual([{ trip: "gt:tec:T1", date: "20261219" }]);
    expect(c.routes).toEqual(["gr:tec:L0064-24183"]);
    expect(c.effect).toBe("no-service");
  });
  it("survives garbage", () => {
    expect(parseGtfsRtAlerts(null).alerts).toEqual([]);
    expect(parseGtfsRtAlerts({ entity: "x" }).alerts).toEqual([]);
  });
});

describe("filters", () => {
  const feed = parseGtfsRtAlerts(FEED);
  it("keeps the asked lines only", () => {
    expect(alertsForRoutes(feed, ["gr:tec:L0727-23616"]).alerts.map((a) => a.id)).toEqual(["rs:tec:sprimont"]);
    expect(alertsForRoutes(feed, ["gr:tec:L0064-24183"]).alerts.map((a) => a.id)).toEqual(["rs:tec:cancel"]);
  });
  it("validates the query", () => {
    expect(parseRoutesQuery("gr:tec:L0065-24185,gr:tec:L0389-24121")).toEqual(["gr:tec:L0065-24185", "gr:tec:L0389-24121"]);
    expect(parseRoutesQuery("65")).toBeNull();
    expect(parseRoutesQuery(null)).toBeNull();
    expect(parseRoutesQuery(Array.from({ length: 13 }, (_, i) => `gr:tec:L00${10 + i}-24185`).join(","))).toBeNull();
  });
});

describe("alertsForCourse", () => {
  const feed = parseGtfsRtAlerts(FEED);
  it("ties a stop notice to the course that serves the stop", () => {
    const found = alertsForCourse(feed.alerts, course65);
    expect(found).toHaveLength(1);
    expect(at(found, 0).stopIndexes).toEqual([2]);
    expect(alertLabel(at(found, 0))).toBe("Arrêt déplacé ou non desservi · Sprimont · travaux");
  });
  it("leaves out a course that does not serve the named stops", () => {
    expect(alertsForCourse(feed.alerts, { ...course65, stopIds: ["gs:tec:A", "gs:tec:B"] })).toEqual([]);
  });
  it("a whole-line notice concerns every course of the line", () => {
    const found = alertsForCourse(feed.alerts, { ...course65, routeId: "gr:tec:L0389-24121" });
    expect(found.map((f) => f.alert.id)).toEqual(["rs:tec:trooz"]);
  });
  it("a cancellation concerns its trip on its date only", () => {
    const c64 = { ...course65, routeId: "gr:tec:L0064-24183", tripId: "gt:tec:T1" };
    expect(alertsForCourse(feed.alerts, c64).map((f) => f.cancelled)).toEqual([true]);
    expect(alertsForCourse(feed.alerts, { ...c64, tripId: "gt:tec:T2" })).toEqual([]);
    expect(alertsForCourse(feed.alerts, { ...c64, ymd: "20261220", fromMs: DAY + 86_400_000, toMs: DAY + 90_000_000 })).toEqual([]);
  });
  it("ignores notices outside the course's time", () => {
    const early = { ...course65, fromMs: Date.UTC(2025, 0, 1), toMs: Date.UTC(2025, 0, 1, 1) };
    expect(alertsForCourse(feed.alerts, early)).toEqual([]);
  });
  it("Ève reads the notice and gives the rule", () => {
    const found = alertsForCourse(feed.alerts, course65);
    const s = alertCourseSentence(at(found, 0), ["A", "B", "Sprimont Hôtel de Ville", "C", "D"]);
    expect(s).toContain("rue de l'Hôtel de Ville");
    expect(s).toContain("L'arrêt Sprimont Hôtel de Ville est touché.");
    expect(s).toContain("suis les panneaux");
  });
});

describe("detour zones", () => {
  const feed = parseGtfsRtAlerts(FEED);
  const alongs = [0, 1000, 2000, 3000, 4000];
  it("spans from before the first named stop to after the last", () => {
    const zones = detourZones(alertsForCourse(feed.alerts, course65), alongs);
    expect(zones).toHaveLength(1);
    expect(at(zones, 0).from).toBe(1300);
    expect(at(zones, 0).to).toBe(2400);
    expect(detourZoneAt(zones, 1200)).toBeNull();
    expect(detourZoneAt(zones, 1500)?.firstStop).toBe(2);
    expect(detourZoneAt(zones, null)).toBeNull();
    expect(detourEnterSentence(at(zones, 0), ["A", "B", "Sprimont Hôtel de Ville"])).toContain("avant Sprimont Hôtel de Ville");
  });
  it("a whole-line notice has no zone: Ève cannot know where", () => {
    expect(detourZones(alertsForCourse(feed.alerts, { ...course65, routeId: "gr:tec:L0389-24121" }), alongs)).toEqual([]);
  });
});

describe("alertWorthSaying", () => {
  const feed = parseGtfsRtAlerts(FEED);
  it("says stop notices and cancellations, and whole-line notices only while recent", () => {
    const stop = at(alertsForCourse(feed.alerts, course65), 0);
    expect(alertWorthSaying(stop, DAY)).toBe(true);
    const line = at(alertsForCourse(feed.alerts, { ...course65, routeId: "gr:tec:L0389-24121" }), 0);
    expect(alertWorthSaying(line, DAY)).toBe(false);
    expect(alertWorthSaying(line, 1745791260_000 + 86_400_000)).toBe(true);
  });
});
