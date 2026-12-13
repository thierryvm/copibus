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

/** Seconds behind the timetable (positive: late, negative: early), or null. */
export function scheduleDelay(stops: readonly StopTime[], alongs: readonly number[], position: number | null, nowSec: number): number | null {
  if (position === null) return null;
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
 * minutes, a breather from five, nothing under that.
 */
export function layover(secondsLeft: number): { readonly kind: LayoverKind; readonly minutes: number; readonly sentence: string } {
  const minutes = Math.max(0, Math.floor(secondsLeft / 60));
  const left = plural(minutes, "minute");
  if (secondsLeft >= COFFEE_MIN_S) return { kind: "coffee", minutes, sentence: `Tu as ${left} avant ton départ : le temps d'un café.` };
  if (secondsLeft >= BREATHER_MIN_S) return { kind: "breather", minutes, sentence: `${left} avant ton départ : de quoi souffler, pas de café.` };
  return { kind: "none", minutes, sentence: minutes > 0 ? `Départ dans ${left} : pas de pause.` : "C'est l'heure du départ : pas de pause." };
}
