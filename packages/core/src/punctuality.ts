/**
 * Ahead or behind the timetable, and how long the driver can rest at a
 * terminus. Everything comes from the version's timetable and the bus position
 * along the course; nothing is guessed.
 */
import type { StopTime } from "./network.ts";

/** Within a minute of the timetable, the bus is on time. */
export const ON_TIME_S = 60;
/** From this long before the next departure, the driver has time for a coffee. */
export const COFFEE_MIN_S = 10 * 60;
/** Under this, there is no pause at all: the driver gets ready to leave. */
export const BREATHER_MIN_S = 5 * 60;

/**
 * When the timetable puts the bus at `position` (metres along the course):
 * the departure from a stop it stands at, otherwise a time between the two
 * stops around it, in proportion to the distance. Null without a timetable.
 */
export function scheduledTimeAt(stops: readonly StopTime[], alongs: readonly number[], position: number): number | null {
  const first = stops[0];
  const a0 = alongs[0];
  if (!first || a0 === undefined || stops.length !== alongs.length) return null;
  if (position <= a0) return first.departure;
  for (let i = 1; i < stops.length; i++) {
    const prev = stops[i - 1];
    const next = stops[i];
    const pa = alongs[i - 1];
    const na = alongs[i];
    if (!prev || !next || pa === undefined || na === undefined) return null;
    if (position <= na) {
      const f = na > pa ? (position - pa) / (na - pa) : 1;
      return prev.departure + f * (next.arrival - prev.departure);
    }
  }
  const last = stops[stops.length - 1];
  return last ? last.arrival : null;
}

/** Within this distance of a stop, the bus stands at it (GPS error included). */
export const AT_STOP_M = 30;

/**
 * Seconds behind the timetable (positive: late, negative: early), or null.
 * Standing at a stop during its scheduled dwell (between its arrival and its
 * departure) is on time: only arriving after the departure time is late.
 */
export function scheduleDelay(stops: readonly StopTime[], alongs: readonly number[], position: number | null, nowSec: number): number | null {
  if (position === null || stops.length !== alongs.length) return null;
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i];
    const a = alongs[i];
    if (!s || a === undefined || Math.abs(position - a) > AT_STOP_M) continue;
    if (nowSec < s.arrival) return nowSec - s.arrival;
    return nowSec > s.departure ? nowSec - s.departure : 0;
  }
  const due = scheduledTimeAt(stops, alongs, position);
  return due === null ? null : nowSec - due;
}

export type Punctuality = { readonly kind: "on-time" } | { readonly kind: "late" | "early"; readonly minutes: number };

export function punctuality(delaySec: number): Punctuality {
  if (Math.abs(delaySec) < ON_TIME_S) return { kind: "on-time" };
  const minutes = Math.round(Math.abs(delaySec) / 60);
  return { kind: delaySec > 0 ? "late" : "early", minutes };
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

/** Short, for the screen: "À l'heure", "+3 min", "2 min d'avance". */
export function punctualityLabel(p: Punctuality): string {
  if (p.kind === "on-time") return "À l'heure";
  return p.kind === "late" ? `+${p.minutes} min` : `${p.minutes} min d'avance`;
}

/** For Ève: "Tu es à l'heure.", "Tu as 3 minutes de retard.", "Tu as 2 minutes d'avance." */
export function spokenPunctuality(p: Punctuality): string {
  if (p.kind === "on-time") return "Tu es à l'heure.";
  return `Tu as ${plural(p.minutes, "minute")} ${p.kind === "late" ? "de retard" : "d'avance"}.`;
}

export type LayoverKind = "coffee" | "breather" | "none";

/**
 * What the time left before the next departure allows: a coffee from ten
 * minutes, a breather from five, nothing under that. `planned`: the time comes
 * from the timetable alone (arrival not confirmed, or a step looked at ahead),
 * so Ève says it is the planned pause, not the time really left.
 */
export function layover(
  secondsLeft: number,
  planned = false,
): { readonly kind: LayoverKind; readonly minutes: number; readonly sentence: string } {
  const minutes = Math.max(0, Math.floor(secondsLeft / 60));
  const left = plural(minutes, "minute");
  if (planned) {
    if (secondsLeft >= COFFEE_MIN_S) return { kind: "coffee", minutes, sentence: `Pause prévue de ${left} : le temps d'un café, si tu arrives à l'heure.` };
    if (secondsLeft >= BREATHER_MIN_S) return { kind: "breather", minutes, sentence: `Pause prévue de ${left} : de quoi souffler, pas de café.` };
    return { kind: "none", minutes, sentence: "Pas de pause prévue au terminus." };
  }
  if (secondsLeft >= COFFEE_MIN_S) return { kind: "coffee", minutes, sentence: `Tu as ${left} avant ton départ : le temps d'un café.` };
  if (secondsLeft >= BREATHER_MIN_S) return { kind: "breather", minutes, sentence: `${left} avant ton départ : de quoi souffler, pas de café.` };
  if (minutes > 0) return { kind: "none", minutes, sentence: `Départ dans ${left} : pas de pause.` };
  if (secondsLeft > 0) return { kind: "none", minutes, sentence: "Départ dans moins d'une minute : pas de pause." };
  return { kind: "none", minutes, sentence: "C'est l'heure du départ : pas de pause." };
}

/** During the pause itself: the time left, never "pas de pause" to a driver who is having one. */
export function pauseLeft(secondsLeft: number): string {
  const minutes = Math.max(0, Math.floor(secondsLeft / 60));
  const left = plural(minutes, "minute");
  if (secondsLeft >= COFFEE_MIN_S) return `Il te reste ${left} de pause : le temps d'un café.`;
  if (secondsLeft >= BREATHER_MIN_S) return `Il te reste ${left} de pause : de quoi souffler, pas de café.`;
  // Rounded up, like the call five minutes before leaving.
  return secondsLeft > 0 ? `Départ dans ${plural(Math.ceil(secondsLeft / 60), "minute")} : mets-toi en place.` : "C'est l'heure du départ.";
}

/** Ève calls the driver back this long before a departure: first early, then again. */
export const DEPARTURE_NUDGES_S = [5 * 60, 2 * 60] as const;

/** Before leaving a terminus: a first warning, then a firmer call to get in place. */
export function departureNudge(stopName: string, secondsLeft: number): string {
  const minutes = Math.max(1, Math.ceil(secondsLeft / 60));
  const when = minutes > 1 ? `dans ${minutes} minutes` : "dans une minute";
  if (secondsLeft > 2 * 60) return `Départ ${when} de ${stopName}. On termine le café et on se prépare tranquillement.`;
  return `Eh oh ! Départ ${when} de ${stopName}. C'est l'heure de te mettre en place pour charger les voyageurs.`;
}

/** After an empty run, the bus counts as arrived this close to the next first stop (a waiting spot nearby counts). */
export const EMPTY_ARRIVED_M = 600;
/** Closer than this, the bus counts as arrived even while still rolling. */
const EMPTY_ARRIVED_NEAR_M = 150;
/** Slower than this (m/s), the bus is parked or about to be. */
const PARKED_SPEED = 1.5;

/**
 * At the end of an empty run, the pause the driver really has before the next
 * course leaves: from the clock, once the bus is near the first stop and stopped
 * (or very close). Null while it is still on its way, so nothing is said early.
 */
export function emptyRunArrival(
  distanceM: number,
  speed: number | null,
  secondsLeft: number,
): { readonly kind: LayoverKind; readonly minutes: number; readonly sentence: string } | null {
  if (distanceM > EMPTY_ARRIVED_M) return null;
  const parked = speed !== null && speed < PARKED_SPEED;
  if (!parked && distanceM > EMPTY_ARRIVED_NEAR_M) return null;
  return layover(secondsLeft);
}
