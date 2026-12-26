import { describe, expect, it } from "vitest";
import { connectionAnswer, dayConnections, nextConnection, type AnswerLeg } from "./eveAnswer.ts";
import type { StopTime } from "./network.ts";

const at = (clock: string) => {
  const [h, m] = clock.split(":");
  return Number(h) * 3600 + Number(m) * 60;
};
const stop = (name: string, clock: string) =>
  ({ stop: { id: name, name, lat: 50.5, lon: 5.6 }, arrival: at(clock), departure: at(clock), dist_m: 0 }) as unknown as StopTime;

const chenee = { at: "07:05", stop: "Chênée Pont", line: "65", trip: "10", time: "07:08", from: "Sprimont" };
const hamoir = { at: "17:07", stop: "Aywaille gare", line: "165", trip: "217", time: "17:10", toward: "Hamoir" };
const tilleul = { at: "17:17", stop: "Louveigné Tilleul", line: "727", trip: "12", time: "17:12" };
const legs: AnswerLeg[] = [
  { course: "64-2", stops: [stop("A", "06:50"), stop("CHENEE Pont", "07:05"), stop("B", "07:20")], connections: [chenee] },
  { course: "465-244", stops: [stop("C", "16:40"), stop("AYWAILLE Gare", "17:07")], connections: [hamoir] },
];

describe("which connection the driver means", () => {
  const all = dayConnections(legs);
  it("places each one on its course", () => {
    expect(all.map((d) => [d.leg, d.at, d.key])).toEqual([
      [0, 1, "64-2:1:65:10:07:05"],
      [1, 1, "465-244:1:165:217:17:07"],
    ]);
  });
  it("takes the first one not behind the bus, however late it runs", () => {
    expect(nextConnection(all, at("07:30"), { leg: 0, nextStop: 1 })?.c).toBe(chenee);
    expect(nextConnection(all, at("07:00"), { leg: 0, nextStop: 2 })?.c).toBe(hamoir);
    expect(nextConnection(all, at("17:07"), { leg: 1, nextStop: 2 })).toBeNull();
  });
  it("follows the clock when the bus is not placed", () => {
    expect(nextConnection(all, at("07:09"), null)?.c).toBe(chenee);
    expect(nextConnection(all, at("07:11"), null)?.c).toBe(hamoir);
    expect(nextConnection(all, at("18:00"), null)).toBeNull();
  });
});

describe("the answer", () => {
  const now = at("06:56");
  const ask = (c: typeof chenee | typeof hamoir | typeof tilleul, state: Parameters<typeof connectionAnswer>[0]["state"], mySec: number, there = false, nowSec = now) =>
    connectionAnswer({ c, state, nowSec, mySec, there });

  it("says how long the driver will wait, from the live bus", () => {
    expect(ask(chenee, { kind: "coming", minutes: 12 }, at("07:05"))).toBe(
      "Correspondance à Chênée Pont. La 65 y arrive dans 12 minutes, toi dans 9 minutes. Tu devras l'attendre environ 3 minutes.",
    );
    expect(ask(chenee, { kind: "coming", minutes: 4 }, at("07:05"))).toContain("Elle y sera avant toi, tu ne devras pas l'attendre.");
  });
  it("says so when it only has the sheet's time", () => {
    expect(ask(chenee, { kind: "due", minutes: 12 }, at("07:05"))).toBe(
      "Correspondance à Chênée Pont. La 65 y est prévue à 7 h 08, toi dans 9 minutes. Tu devras l'attendre environ 3 minutes. Je n'ai pas sa position en direct.",
    );
  });
  it("never says who waits when the sheet does not", () => {
    const text = ask(tilleul, { kind: "coming", minutes: 4 }, at("17:17"), false, at("17:08"));
    expect(text).toContain("Elle y sera 5 minutes avant toi.");
    expect(text).not.toMatch(/attend/i);
  });
  it("tells a bus that has passed, wherever the driver is", () => {
    expect(ask(chenee, { kind: "gone" }, at("07:05"))).toBe("Correspondance à Chênée Pont. Ta correspondance, la 65, est déjà passée : tu peux y aller.");
  });
  it("gives the plain verdict at the stop", () => {
    expect(ask(chenee, { kind: "coming", minutes: 3 }, now, true)).toBe("Correspondance à Chênée Pont. Attends la 65, elle arrive dans 3 minutes.");
  });
  it("gives clock times for a connection far ahead", () => {
    expect(ask(hamoir, { kind: "due", minutes: 600 }, at("17:07"))).toBe(
      "Ta prochaine correspondance est à 17 h 07, à Aywaille gare : la 165, vers Hamoir, prévue à 17 h 10. Elle prend tes voyageurs.",
    );
  });
});
