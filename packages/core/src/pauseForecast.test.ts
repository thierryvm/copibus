import { describe, expect, it } from "vitest";
import type { StopTime } from "./network.ts";
import { clearOfTurns } from "./guidance.ts";
import { PAUSE_SAID_MIN_M, pauseForecast, pauseSaidAt, secondsToTerminus } from "./pauseForecast.ts";

const h = (hh: number, mm: number) => hh * 3600 + mm * 60;
const stop = (id: string, at: number): StopTime => ({ stop: { id, name: id, lat: 50.5, lon: 5.7, quai: null, parent: null, parent_name: null }, arrival: at, departure: at, dist_m: 0 });

describe("the pause at the terminus, told ahead", () => {
  it("counts the course still to run at the timetable's pace", () => {
    const stops = [stop("a", h(13, 43)), stop("b", h(14, 11)), stop("c", h(14, 15))];
    expect(secondsToTerminus(stops, [0, 9000, 11000], 10000)).toBe(120);
    expect(secondsToTerminus(stops, [0, 9000, 11000], 12000)).toBe(0);
    expect(secondsToTerminus(stops, [0, 9000, 11000], null)).toBeNull();
  });

  it("takes the delay or the advance off, and says it", () => {
    expect(pauseForecast(19 * 60 + 20, 3 * 60, h(13, 43)).sentence).toBe("Tu as 3 minutes de retard : au terminus, il te restera environ 19 minutes de pause, le temps d'un café. Départ à 13:43.");
    expect(pauseForecast(7 * 60, -2 * 60, h(14, 20)).sentence).toBe("Tu as 2 minutes d'avance : au terminus, il te restera environ 7 minutes de pause. Départ à 14:20.");
    expect(pauseForecast(5 * 60, 10, h(14, 20))).toMatchObject({ kind: "breather", minutes: 5, label: "Pause au terminus : environ 5 min" });
  });

  it("says plainly when there is no pause (Guillemins, 22/12)", () => {
    expect(pauseForecast(3 * 60, 2 * 60, h(14, 20)).sentence).toBe("Tu as 2 minutes de retard : pas de vraie pause au terminus, environ 3 minutes. Départ à 14:20.");
    expect(pauseForecast(30, 4 * 60, h(14, 20)).sentence).toBe("Tu as 4 minutes de retard : pas de pause au terminus, tu repars aussitôt. Départ à 14:20.");
    expect(pauseForecast(-60, 6 * 60, h(14, 20)).minutes).toBe(0);
  });

  it("waits while a turn is due", () => {
    const turns = [{ type: 10, along: 1000, street: null }];
    expect(clearOfTurns(turns, 700, 10)).toBe(true);
    expect(clearOfTurns(turns, 850, 10)).toBe(false);
    expect(clearOfTurns(turns, 700, 25)).toBe(false);
    expect(clearOfTurns(turns, 1010, 10)).toBe(false);
    expect(clearOfTurns(turns, 1020, 10)).toBe(true);
  });

  it("is told about a minute before the terminus, by the bus's place, not the timetable alone", () => {
    const stops = [stop("a", h(17, 0)), stop("b", h(17, 20)), stop("c", h(17, 24))];
    const alongs = [0, 9000, 9900];
    // 900 m planned in 4 minutes: a quarter of them for the last minute.
    expect(pauseSaidAt(stops, alongs, [])).toBe(9675);
    // A turn 200 m before the end: told right after it.
    expect(pauseSaidAt(stops, alongs, [{ type: 10, along: 9700, street: null }])).toBe(9720);
    // Turns to the very end: told before them.
    const busy = [9700, 9800].map((along) => ({ type: 10, along, street: null }));
    expect(pauseSaidAt(stops, alongs, busy)).toBeLessThan(9550);
    expect(pauseSaidAt(stops, [0, 100, 9900], [])).toBeLessThanOrEqual(9900 - PAUSE_SAID_MIN_M);
    expect(pauseSaidAt([], [], [])).toBeNull();
  });
});
