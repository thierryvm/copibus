/**
 * The pause that waits at the terminus, told before the bus gets there: from the
 * timetable still to run and how late or early the bus is. Nothing is guessed: the
 * rest of the course is taken at its timetable pace, and Ève says "environ".
 */
import { clearOfTurns, type TurnManeuver } from "./guidance.ts";
import type { StopTime } from "./network.ts";
import { BREATHER_MIN_S, COFFEE_MIN_S, punctuality, scheduledTimeAt, type LayoverKind } from "./punctuality.ts";
import { formatClock } from "./time.ts";

/** The pause is shown on screen, silently, this long before the terminus (timetable). */
export const FORECAST_S = 4 * 60;
/** Ève says it about a minute before the terminus... */
export const PAUSE_SAID_S = 60;
/**
 * ...and never further than this. The timetable alone is not enough: Place Général Leman is 3 or 4
 * minutes from the Guillemins on paper, more than 5 in the evening traffic (22/12: "beaucoup trop tôt").
 */
export const PAUSE_SAID_MAX_M = 600;
/** Closer than this, the arrival itself tells the pause. */
export const PAUSE_SAID_MIN_M = 150;
/** Pace of a bus on its last streets (m/s): how far it goes while Ève speaks. */
const LAST_STREETS_MS = 7;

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

/**
 * Metres along the course where Ève tells the pause: the first place free of turns in the last
 * minute or so, else the last one before it. Null for a course without a position to measure from.
 */
export function pauseSaidAt(stops: readonly StopTime[], alongs: readonly number[], maneuvers: readonly TurnManeuver[]): number | null {
  const end = alongs.at(-1);
  if (end === undefined) return null;
  const last = Math.max(0, end - PAUSE_SAID_MIN_M);
  let from = Math.max(0, end - PAUSE_SAID_MAX_M);
  while (from < last && (secondsToTerminus(stops, alongs, from) ?? 0) > PAUSE_SAID_S) from += 5;
  from = Math.min(from, last);
  for (let m = from; m <= last; m += 5) if (pauseFitsAt(maneuvers, m)) return m;
  for (let m = from; m >= 0; m -= 5) if (pauseFitsAt(maneuvers, m)) return m;
  return from;
}

/** True when the pause can be told here without running into a turn. */
export function pauseFitsAt(maneuvers: readonly TurnManeuver[], along: number): boolean {
  return clearOfTurns(maneuvers, along, LAST_STREETS_MS);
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
