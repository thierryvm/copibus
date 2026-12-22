import { describe, expect, it } from "vitest";
import type { StopTime } from "./network.ts";
import { departureNudge, emptyRunArrival, layover, pauseLeft, punctuality, punctualityLabel, scheduleDelay, scheduledTimeAt, spokenPunctuality } from "./punctuality.ts";

const h = (hh: number, mm: number) => hh * 3600 + mm * 60;
const stop = (id: string, arrival: number, departure = arrival): StopTime => ({
  stop: { id, name: id, lat: 50.5, lon: 5.7, quai: null, parent: null, parent_name: null },
  arrival,
  departure,
  dist_m: 0,
});
// 64-2 like: Banneux 08:39, a stop 2 km on at 08:45, Guillemins 10 km on at 09:20.
const stops = [stop("banneux", h(8, 39)), stop("louveigne", h(8, 45)), stop("guillemins", h(9, 20))];
const alongs = [0, 2000, 10000];

describe("scheduledTimeAt", () => {
  it("is the departure at the first stop and the arrival at the terminus", () => {
    expect(scheduledTimeAt(stops, alongs, 0)).toBe(h(8, 39));
    expect(scheduledTimeAt(stops, alongs, 10000)).toBe(h(9, 20));
  });

  it("shares the time between two stops in proportion to the distance", () => {
    expect(scheduledTimeAt(stops, alongs, 1000)).toBe(h(8, 42));
  });

  it("refuses a course whose stops and distances do not match", () => {
    expect(scheduledTimeAt(stops, [0, 2000], 500)).toBeNull();
  });
});

describe("scheduleDelay", () => {
  it("is late when the bus is behind where the timetable puts it", () => {
    expect(scheduleDelay(stops, alongs, 2000, h(8, 48))).toBe(3 * 60);
  });

  it("is early when the bus is ahead", () => {
    expect(scheduleDelay(stops, alongs, 2000, h(8, 43))).toBe(-2 * 60);
  });

  it("counts the scheduled dwell at a stop as on time", () => {
    // Louveigné: arrives 08:45, leaves 08:47.
    const dwell = [stop("banneux", h(8, 39)), stop("louveigne", h(8, 45), h(8, 47)), stop("guillemins", h(9, 20))];
    expect(scheduleDelay(dwell, alongs, 2000, h(8, 46))).toBe(0);
    expect(scheduleDelay(dwell, alongs, 2010, h(8, 47))).toBe(0);
    expect(scheduleDelay(dwell, alongs, 2000, h(8, 44))).toBe(-60);
    expect(scheduleDelay(dwell, alongs, 1990, h(8, 50))).toBe(3 * 60);
    // Past the stop, the time runs from its departure, not its arrival.
    expect(scheduledTimeAt(dwell, alongs, 2000)).toBe(h(8, 45));
    expect(scheduledTimeAt(dwell, alongs, 6000)).toBe(h(8, 47) + 33 * 30);
  });

  it("knows nothing without a position", () => {
    expect(scheduleDelay(stops, alongs, null, h(8, 43))).toBeNull();
  });
});

describe("punctuality", () => {
  it("calls a bus within a minute on time", () => {
    expect(punctuality(59)).toEqual({ kind: "on-time" });
    expect(punctualityLabel(punctuality(-30))).toBe("À l'heure");
    expect(spokenPunctuality(punctuality(0))).toBe("Tu es à l'heure.");
  });

  it("says late and early in whole minutes", () => {
    expect(punctualityLabel(punctuality(185))).toBe("+3 min");
    expect(spokenPunctuality(punctuality(185))).toBe("Tu as 3 minutes de retard.");
    expect(punctualityLabel(punctuality(-120))).toBe("2 min d'avance");
    expect(spokenPunctuality(punctuality(-60))).toBe("Tu as 1 minute d'avance.");
  });
});

describe("the pause under way", () => {
  it("tells what is left, and never \"pas de pause\" to a driver who had one (Guillemins, 22/12)", () => {
    expect(pauseLeft(47 * 60 + 30)).toBe("Il te reste 47 minutes de pause : le temps d'un café.");
    expect(pauseLeft(5 * 60)).toBe("Il te reste 5 minutes de pause : de quoi souffler, pas de café.");
    expect(pauseLeft(4 * 60 + 50)).toBe("Départ dans 5 minutes : mets-toi en place.");
    expect(pauseLeft(60)).toBe("Départ dans 1 minute : mets-toi en place.");
    expect(pauseLeft(-5)).toBe("C'est l'heure du départ.");
  });
});

describe("layover", () => {
  it("allows a coffee from ten minutes before the next departure", () => {
    expect(layover(18 * 60)).toMatchObject({ kind: "coffee", minutes: 18, sentence: "Tu as 18 minutes avant ton départ : le temps d'un café." });
    expect(layover(10 * 60).kind).toBe("coffee");
  });

  it("leaves only a breather between five and ten minutes", () => {
    expect(layover(9 * 60 + 59)).toMatchObject({ kind: "breather", minutes: 9 });
    expect(layover(5 * 60).kind).toBe("breather");
  });

  it("allows no pause under five minutes, nor when the departure is due", () => {
    expect(layover(4 * 60).sentence).toBe("Départ dans 4 minutes : pas de pause.");
    expect(layover(-30).sentence).toBe("C'est l'heure du départ : pas de pause.");
  });

  it("never says the departure is due while seconds remain", () => {
    expect(layover(45).sentence).toBe("Départ dans moins d'une minute : pas de pause.");
    expect(layover(0).sentence).toBe("C'est l'heure du départ : pas de pause.");
  });

  it("says the planned pause when the arrival is not confirmed", () => {
    expect(layover(9 * 60, true).sentence).toBe("Pause prévue de 9 minutes : de quoi souffler, pas de café.");
    expect(layover(15 * 60, true).sentence).toBe("Pause prévue de 15 minutes : le temps d'un café, si tu arrives à l'heure.");
    expect(layover(2 * 60, true).sentence).toBe("Pas de pause prévue au terminus.");
  });
});

describe("departureNudge", () => {
  it("calls the driver back to the stop before the departure", () => {
    expect(departureNudge("Guillemins Quai D", 120)).toBe(
      "Eh oh ! Départ dans 2 minutes de Guillemins Quai D. C'est l'heure de te mettre en place pour charger les voyageurs.",
    );
    expect(departureNudge("Guillemins Quai D", 50)).toContain("Départ dans une minute");
    expect(departureNudge("Guillemins Quai D", 300)).toBe("Départ dans 5 minutes de Guillemins Quai D. On termine le café et on se prépare tranquillement.");
  });
});

describe("emptyRunArrival", () => {
  it("says nothing while the bus is still on its way", () => {
    expect(emptyRunArrival(2000, 0, 660)).toBeNull();
    expect(emptyRunArrival(450, 12, 660)).toBeNull();
    expect(emptyRunArrival(450, null, 660)).toBeNull();
  });
  it("gives the pause really left once parked near the first stop", () => {
    // 204: empty from the Guillemins, parked Rue Monchamps (~450 m from Air Pur), 11 min before 07:45.
    expect(emptyRunArrival(450, 0, 11 * 60)?.sentence).toBe("Tu as 11 minutes avant ton départ : le temps d'un café.");
    // Late arrival: less left, computed from the clock.
    expect(emptyRunArrival(450, 0.5, 4 * 60 + 20)?.sentence).toBe("Départ dans 4 minutes : pas de pause.");
  });
  it("counts the bus as arrived right at the stop even when still rolling", () => {
    expect(emptyRunArrival(100, 8, 7 * 60)?.minutes).toBe(7);
  });
});
