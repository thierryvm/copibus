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

/**
 * Who holds for whom. "driver": this bus waits for the other one, whose
 * passengers come to us (the sheet says where it comes from). "other": the
 * other bus takes our passengers and holds for us (the sheet says only where
 * it goes). "unknown" when the sheet says both or neither: Copibus then tells
 * where the other bus is, never who must wait.
 */
export type ConnectionRole = "driver" | "other" | "unknown";

export function connectionRole(c: Connection): ConnectionRole {
  if (c.waits) return c.waits;
  if (c.from && !c.toward) return "driver";
  if (c.toward && !c.from) return "other";
  return "unknown";
}

/** What Copibus knows of the connection's own bus from the live feed. */
export interface ConnectionLive {
  /** Straight-line metres from the other bus to the stop. */
  readonly metres: number;
  /** "arrived": it ended its trip at the stop and left the feed. */
  readonly motion: "at-stop" | "approaching" | "leaving" | "arrived" | "unknown";
  /** When it is expected at the stop (seconds since the service day's midnight), when its route tells. */
  readonly etaSec?: number | undefined;
}

export type ConnectionState =
  /** Live: the other bus comes to the stop; minutes until it is there. */
  | { readonly kind: "coming"; readonly minutes: number }
  /** Live: the other bus stands at the stop. */
  | { readonly kind: "here" }
  /** The other bus ended its trip at the stop: its passengers are there. */
  | { readonly kind: "arrived" }
  /** Live: the other bus has left the stop, or drives away from it. */
  | { readonly kind: "gone" }
  /** Live but its way is not clear (standing away from the stop, no heading). */
  | { readonly kind: "seen"; readonly metres: number }
  /** No live position: the sheet's time is ahead, in this many minutes. */
  | { readonly kind: "due"; readonly minutes: number }
  /** No live position and the sheet's time has passed this many minutes ago. */
  | { readonly kind: "unsure"; readonly minutes: number }
  /** No live position and no time on the sheet. */
  | { readonly kind: "none" };

/** A bus at 30 km/h on average, for minutes from a distance when its route says nothing. */
const BUS_MPS = 30_000 / 3600;

/**
 * Where the connection stands at `nowSec` (seconds since the service day's
 * midnight): from the live position when there is one, otherwise from the
 * sheet's time. Never says "gone" without a live bus seen leaving.
 */
export function connectionState(c: Connection, nowSec: number, live: ConnectionLive | null): ConnectionState {
  const due = c.time ? minutes(c.time) * 60 : null;
  if (live) {
    if (live.motion === "at-stop") return { kind: "here" };
    if (live.motion === "arrived") return { kind: "arrived" };
    if (live.motion === "leaving") return { kind: "gone" };
    if (live.motion === "approaching") {
      const byRoute = live.etaSec !== undefined ? live.etaSec - nowSec : -1;
      const sec = byRoute > 0 ? byRoute : live.metres / BUS_MPS;
      return { kind: "coming", minutes: Math.max(1, Math.round(sec / 60)) };
    }
    return { kind: "seen", metres: live.metres };
  }
  if (due === null) return { kind: "none" };
  const left = due - nowSec;
  return left >= 0 ? { kind: "due", minutes: Math.ceil(left / 60) } : { kind: "unsure", minutes: Math.floor(-left / 60) };
}

function inMinutes(n: number, voice: boolean): string {
  if (n <= 1) return voice ? "dans une minute" : "dans 1 min";
  return voice ? `dans ${n} minutes` : `dans ${n} min`;
}

function far(metres: number, voice: boolean): string {
  if (metres < 1000) return `${Math.round(metres / 50) * 50} ${voice ? "mètres" : "m"}`;
  const km = (metres / 1000).toFixed(1).replace(".", ",");
  return voice ? `${km} kilomètre${metres >= 2000 ? "s" : ""}` : `${km} km`;
}

/** The answer to "do I wait or do I go?", in one line for the card (tone says how to colour it). */
export interface ConnectionVerdict {
  /** "go": nothing to wait for; "wait": hold the bus; "info": the other bus holds, or Copibus cannot tell. */
  readonly tone: "go" | "wait" | "info";
  readonly label: string;
  /** What Ève says, short, for a driver at the wheel. */
  readonly sentence: string;
}

export function connectionVerdict(c: Connection, state: ConnectionState): ConnectionVerdict {
  const role = connectionRole(c);
  const bus = `la ${c.line}`;
  const Bus = `La ${c.line}`;
  const at = c.time ? ` de ${spoken(c.time)}` : "";
  const atCard = c.time ? ` de ${c.time}` : "";
  switch (state.kind) {
    case "gone":
      return role === "other"
        ? { tone: "info", label: `${Bus} est déjà partie`, sentence: `${Bus} est déjà partie : tes voyageurs ne l'auront pas.` }
        : { tone: "go", label: `${Bus} est déjà passée : tu peux y aller`, sentence: `Ta correspondance, ${bus}, est déjà passée : tu peux y aller.` };
    case "here":
      return role === "other"
        ? { tone: "info", label: `${Bus} est à l'arrêt, elle t'attend`, sentence: `${Bus} est à l'arrêt, elle t'attend.` }
        : role === "unknown"
          ? { tone: "wait", label: `${Bus} est à l'arrêt : échangez les voyageurs`, sentence: `${Bus} est à l'arrêt : échangez les voyageurs avant de partir.` }
          : { tone: "wait", label: `${Bus} est à l'arrêt : prends ses voyageurs`, sentence: `${Bus} est à l'arrêt : prends ses voyageurs avant de partir.` };
    case "arrived":
      return role === "other"
        ? { tone: "info", label: `${Bus} est arrivée`, sentence: `${Bus} est arrivée à l'arrêt.` }
        : { tone: "go", label: `${Bus} est arrivée : prends ses voyageurs`, sentence: `${Bus} est arrivée : prends ses voyageurs et tu peux y aller.` };
    case "coming":
      return role === "other"
        ? { tone: "info", label: `${Bus} arrive ${inMinutes(state.minutes, false)}`, sentence: `${Bus} arrive ${inMinutes(state.minutes, true)}, elle prendra tes voyageurs.` }
        : { tone: "wait", label: `Attends ${bus} : elle arrive ${inMinutes(state.minutes, false)}`, sentence: `Attends ${bus}, elle arrive ${inMinutes(state.minutes, true)}.` };
    case "seen":
      return {
        tone: "info",
        label: `${Bus} est à ${far(state.metres, false)}, sens pas clair`,
        sentence: `${Bus} est à ${far(state.metres, true)}, mais je ne vois pas si elle vient ou si elle s'en va.`,
      };
    case "due":
      return role === "other"
        ? { tone: "info", label: `${Bus}${atCard} prend tes voyageurs (horaire)`, sentence: `${Bus}${at} prendra tes voyageurs.` }
        : role === "driver"
          ? { tone: "wait", label: `Attends ${bus}${atCard} : ${inMinutes(state.minutes, false)} (horaire)`, sentence: `Attends ${bus}${at}, prévue ${inMinutes(state.minutes, true)}.` }
          : { tone: "info", label: `${Bus}${atCard} : ${inMinutes(state.minutes, false)} (horaire)`, sentence: `${Bus}${at} est prévue ${inMinutes(state.minutes, true)}.` };
    case "unsure":
      return {
        tone: "info",
        label: `${Bus} prévue à ${c.time} : pas de position en direct, vérifie`,
        sentence: `${Bus} était prévue à ${spoken(c.time ?? "00:00")}. Je n'ai pas sa position en direct : vérifie si elle est passée.`,
      };
    case "none":
      return role === "driver"
        ? { tone: "wait", label: `Attends ${bus} : pas d'heure ni de position`, sentence: `Attends ${bus}. Je n'ai ni son heure ni sa position.` }
        : { tone: "info", label: `${Bus} : pas d'heure ni de position`, sentence: `Je n'ai ni l'heure ni la position de ${bus}.` };
  }
}

/** "Tu attends" / "Elle t'attend" / "" for the card, before the verdict. */
export function connectionRoleLabel(c: Connection): string {
  const role = connectionRole(c);
  return role === "driver" ? "Tu l'attends" : role === "other" ? "Elle prend tes voyageurs" : "";
}
