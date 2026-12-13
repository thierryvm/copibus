/**
 * Connections printed under a service sheet ("à 17 h 07 à Aywaille gare,
 * correspondance avec la ligne 165, voyage 217, à 17 h 10 vers Hamoir"): what
 * the course card shows and what Ève says as the bus nears that stop.
 */
import type { Connection } from "./duty.ts";

function minutes(clock: string): number {
  const [h, m] = clock.split(":");
  return Number(h) * 60 + Number(m);
}

function spoken(clock: string): string {
  const [h, m] = clock.split(":");
  const hours = String(Number(h) % 24);
  return m === "00" ? `${hours} heures` : `${hours} h ${m}`;
}

function other(c: Connection, voice: boolean): string {
  const trip = c.trip ? `, voyage ${c.trip}` : "";
  const time = c.time ? (voice ? `, à ${spoken(c.time)}` : ` à ${c.time}`) : "";
  const from = c.from ? `, qui vient de ${c.from}` : "";
  const toward = c.toward ? `, vers ${c.toward}` : "";
  return `ligne ${c.line}${trip}${time}${from}${toward}`;
}

/** "Correspondance à Aywaille gare : ligne 165, voyage 217, à 17 h 10, vers Hamoir." */
export function connectionSentence(c: Connection): string {
  return `Correspondance à ${c.stop} : ${other(c, true)}.`;
}

/** "17:07 Aywaille gare : ligne 165, voyage 217 à 17:10, vers Hamoir" for the course card. */
export function connectionLabel(c: Connection): string {
  return `${c.at} ${c.stop} : ${other(c, false)}`;
}

function words(name: string): Set<string> {
  return new Set(
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1),
  );
}

/**
 * The stop of the course where the connection is given: among the stops the
 * course reaches or leaves at the sheet's minute, the one whose name shares the
 * most words with the sheet's stop (the first one when names are not given or
 * none match). Null when no stop of the timetable matches that minute: the
 * connection is then shown but never placed on the road.
 */
export function connectionStopIndex(
  times: readonly { readonly arrival: number; readonly departure: number }[],
  c: Connection,
  names?: readonly string[],
): number | null {
  const at = minutes(c.at);
  const wanted = words(c.stop);
  let best: number | null = null;
  let bestScore = -1;
  times.forEach((t, i) => {
    if (Math.floor(t.arrival / 60) !== at && Math.floor(t.departure / 60) !== at) return;
    const name = names?.[i];
    const score = name === undefined ? 0 : [...words(name)].filter((w) => wanted.has(w)).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}
