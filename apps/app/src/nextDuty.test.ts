import { describe, expect, it } from "vitest";
import type { StopTime } from "@copibus/core";
import { breakSentence, nextDutySentence, type DayAhead, type RankedLeg } from "./nextDuty.ts";

const off: DayAhead = { kind: "off" };
const unknown: DayAhead = { kind: "unknown" };
const duty = (over: object = {}): DayAhead => ({ kind: "duty", service: "202", start: "06:05", place: "Banneux Dépôt", missing: false, ...over });
const SATURDAY = "20261226";

describe("the next service", () => {
  it("is tomorrow's, with its hour and place", () => {
    expect(nextDutySentence([duty(), off], SATURDAY)).toBe("Ton prochain service : demain, le 202, début à 6 h 05, à Banneux Dépôt.");
  });
  it("names the day when it is further away", () => {
    expect(nextDutySentence([off, off, duty()], SATURDAY)).toMatch(/^Ton prochain service : mardi 29 décembre, le 202/);
  });
  it("does not take a hole in the planning for a day off", () => {
    expect(nextDutySentence([unknown, duty()], SATURDAY)).toMatch(/^Le prochain service que je connais : lundi 28 décembre/);
    expect(nextDutySentence([off, unknown], SATURDAY)).toContain("Je ne connais pas ton prochain service");
    expect(nextDutySentence([off, off], SATURDAY)).toBe("Aucun service dans les 2 prochains jours.");
  });
  it("says when the sheet is missing, without inventing an hour", () => {
    expect(nextDutySentence([duty({ start: null, place: null, missing: true })], SATURDAY)).toBe(
      "Ton prochain service : demain, le 202. Je n'ai pas encore la feuille de ce service pour ce type de jour.",
    );
  });
});

describe("the pause", () => {
  const at = (h: number, m: number) => h * 3600 + m * 60;
  const leg = (rank: number, from: number, to: number): RankedLeg => ({ rank, stops: [{ arrival: from, departure: from }, { arrival: to, departure: to }] as unknown as StopTime[] });
  const legs = [leg(0, at(6, 51), at(7, 40)), leg(1, at(7, 43), at(8, 58)), leg(2, at(12, 5), at(13, 0))];

  it("skips a turnaround too short to be one", () => {
    expect(breakSentence(legs, at(7, 0))).toBe("Prochaine pause à 8 h 58 : 3 h 07 avant ton départ de 12 h 05, trajet à vide compris s'il y en a un.");
  });
  it("counts what is left once it has begun", () => {
    expect(breakSentence(legs, at(11, 45))).toMatch(/^Il te reste 20 minutes avant ton départ de 12 h 05/);
  });
  it("never takes a course missing from the timetable for a pause", () => {
    expect(breakSentence([leg(0, at(6, 51), at(7, 40)), leg(2, at(12, 5), at(13, 0))], at(7, 0))).toContain("manque dans les horaires du TEC");
  });
  it("ends with the last course", () => {
    expect(breakSentence(legs, at(12, 30))).toContain("Plus de vraie pause");
  });
});
