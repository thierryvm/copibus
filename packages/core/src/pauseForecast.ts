/**
 * The pause that waits at the terminus, told before the bus gets there: from the
 * timetable still to run and how late or early the bus is. Nothing is guessed: the
 * rest of the course is taken at its timetable pace, and Ève says "environ".
 */
import type { StopTime } from "./network.ts";
import { BREATHER_MIN_S, COFFEE_MIN_S, punctuality, scheduledTimeAt, type LayoverKind } from "./punctuality.ts";
import { formatClock } from "./time.ts";

/** The pause is told this long before the terminus. */
export const FORECAST_S = 4 * 60;

export interface PauseForecast {
  readonly kind: LayoverKind;
  readonly minutes: number;
  readonly sentence: string;
  /** Short, for the screen. */
  readonly label: string;
}

/** Seconds of course still to run, at the timetable's pace; null without a timetable or a position. */
export function secondsToTerminus(stops: readonly StopTime[], alongs: readonly number[], position: number | null): number | null {
  const last = stops.at(-1);
  const due = position === null ? null : scheduledTimeAt(stops, alongs, position);
  return due === null || !last ? null : Math.max(0, last.arrival - due);
}

const minutesOf = (n: number) => `${n} minute${n > 1 ? "s" : ""}`;

/** `pauseSec`: time between the expected arrival and the next departure; `delaySec`: positive when late. */
export function pauseForecast(pauseSec: number, delaySec: number, departure: number): PauseForecast {
  const p = punctuality(delaySec);
  const now = p.kind === "on-time" ? "Tu es à l'heure" : `Tu as ${minutesOf(p.minutes)} ${p.kind === "late" ? "de retard" : "d'avance"}`;
  const minutes = Math.max(0, Math.floor(pauseSec / 60));
  const at = formatClock(departure);
  if (pauseSec >= BREATHER_MIN_S) {
    const coffee = pauseSec >= COFFEE_MIN_S;
    return {
      kind: coffee ? "coffee" : "breather",
      minutes,
      sentence: `${now} : au terminus, il te restera environ ${minutesOf(minutes)} de pause${coffee ? ", le temps d'un café" : ""}. Départ à ${at}.`,
      label: `Pause au terminus : environ ${minutes} min`,
    };
  }
  if (minutes > 0) {
    return { kind: "none", minutes, sentence: `${now} : pas de vraie pause au terminus, environ ${minutesOf(minutes)}. Départ à ${at}.`, label: `Pas de vraie pause : environ ${minutes} min` };
  }
  return { kind: "none", minutes, sentence: `${now} : pas de pause au terminus, tu repars aussitôt. Départ à ${at}.`, label: "Pas de pause au terminus" };
}
