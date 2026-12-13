import { describe, expect, it } from "vitest";
import type { CourseMatch, DutyPlan, DutyVersion } from "@copibus/core";
import { dayStatus } from "./dayStatus.ts";

const version: DutyVersion = { id: "201-NT7", service: "201", days: [7], dayCode: "DI", entries: [] };
const ready: DutyPlan = { status: "ready", version, timetableYmd: "20261213" };
const found = (departsAtStart: boolean) => ({ status: "found", departsAtStart }) as unknown as CourseMatch;

describe("dayStatus", () => {
  it("says nothing is planned without a service", () => {
    expect(dayStatus(null, "ok", null, null)).toBe("none");
  });
  it("waits for the TEC calendar", () => {
    expect(dayStatus("201", "loading", null, null)).toBe("loading");
  });
  it("asks to check when the calendar failed", () => {
    expect(dayStatus("201", "error", null, null)).toBe("check");
  });
  it("is verified only when every course is found at the sheet's time", () => {
    expect(dayStatus("201", "ok", ready, [null, found(true), found(true)])).toBe("verified");
    expect(dayStatus("201", "ok", ready, [found(true), found(false)])).toBe("gap");
    expect(dayStatus("201", "ok", ready, [found(true), { status: "none" }])).toBe("gap");
  });
  it("never calls a day without any course verified", () => {
    expect(dayStatus("201", "ok", ready, [null, null])).toBe("check");
  });
  it("reports a missing version, never a stand-in", () => {
    const plan: DutyPlan = { status: "unselected", selection: { status: "no-version", reason: "no-match", dayCode: "DI" } };
    expect(dayStatus("207", "ok", plan, null)).toBe("missing");
  });
  it("asks to check an ambiguous or unknown day", () => {
    const ambiguous: DutyPlan = { status: "unselected", selection: { status: "ambiguous", candidates: [version, version] } };
    const unknown: DutyPlan = { status: "unselected", selection: { status: "day-unknown", reason: "conflict" } };
    expect(dayStatus("201", "ok", ambiguous, null)).toBe("check");
    expect(dayStatus("201", "ok", unknown, null)).toBe("check");
    expect(dayStatus("201", "ok", { status: "out-of-range" }, null)).toBe("check");
  });
});

describe("courseMatches", () => {
  it("never skips an in-service entry without a course number", async () => {
    const { courseMatches } = await import("./dayStatus.ts");
    const matches = courseMatches(
      [
        { start: "08:00", kind: "HLP", place: "Dépôt", vehicle: null },
        { start: "08:10", kind: "COM", place: "Banneux", vehicle: null },
      ],
      [],
      "20261214",
    );
    expect(matches).toEqual([null, { status: "invalid-course" }]);
    expect(dayStatus("201", "ok", ready, matches)).toBe("gap");
  });
});
