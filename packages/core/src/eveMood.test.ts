import { describe, expect, it } from "vitest";
import { driveMood, idleMood, WORRIED_LATE_MIN, type DriveMoodInput } from "./eveMood.ts";

const calm: DriveMoodInput = { speaking: null, offRoute: false, lateMinutes: 0, connectionNear: false, preparing: false, step: "course" };

describe("driveMood", () => {
  it("rests while driving calmly", () => {
    expect(driveMood(calm)).toBe("repos");
  });

  it("alerts off route, even while talking", () => {
    expect(driveMood({ ...calm, offRoute: true, speaking: "info" })).toBe("alerte");
  });

  it("alerts while saying an alert", () => {
    expect(driveMood({ ...calm, speaking: "alerte" })).toBe("alerte");
  });

  it("talks while the voice talks", () => {
    expect(driveMood({ ...calm, speaking: "info" })).toBe("parle");
  });

  it("is happy while joking or saying something pleasant", () => {
    expect(driveMood({ ...calm, speaking: "detente", step: "transfer" })).toBe("encourage");
    expect(driveMood({ ...calm, speaking: "detente", offRoute: true })).toBe("alerte");
  });

  it("thinks while preparing the day", () => {
    expect(driveMood({ ...calm, preparing: true })).toBe("reflechit");
  });

  it("is glad when the day ends", () => {
    expect(driveMood({ ...calm, step: "end" })).toBe("encourage");
  });

  it("looks worried when clearly late, not for a minute or two", () => {
    expect(driveMood({ ...calm, lateMinutes: WORRIED_LATE_MIN })).toBe("alerte");
    expect(driveMood({ ...calm, lateMinutes: WORRIED_LATE_MIN - 1 })).toBe("repos");
  });

  it("listens out near a connection", () => {
    expect(driveMood({ ...calm, connectionNear: true })).toBe("ecoute");
  });

  it("rests during a pause, even if the last course was late", () => {
    expect(driveMood({ ...calm, step: "transfer", lateMinutes: 9 })).toBe("repos");
    expect(driveMood({ ...calm, step: "depot" })).toBe("repos");
    expect(driveMood({ ...calm, step: "before" })).toBe("repos");
  });
});

describe("idleMood", () => {
  it("follows the voice", () => {
    expect(idleMood(null)).toBe("repos");
    expect(idleMood("info")).toBe("parle");
    expect(idleMood("alerte")).toBe("alerte");
    expect(idleMood("detente")).toBe("encourage");
  });
});
