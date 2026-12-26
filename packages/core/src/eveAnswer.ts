/**
 * What Ève answers when the driver touches her: where the connection stands,
 * seen from where the driver is ("she is there in 4 minutes, you in 9"), which
 * is more than the verdict said at the stop itself.
 */
import { connectionRole, connectionStopIndex, connectionVerdict, type ConnectionState } from "./connections.ts";
import type { Connection } from "./duty.ts";
import type { Stop, StopTime } from "./network.ts";

/** A course of the day, as far as an answer needs it. */
export interface AnswerLeg {
  readonly course: string;
  readonly stops: readonly StopTime[];
  readonly connections?: readonly Connection[] | undefined;
}

/** A connection of the day, placed on its course. */
export interface DayConnection {
  readonly c: Connection;
  /** Identifies the connection within the day; the same key as on the driving screen. */
  readonly key: string;
  readonly leg: number;
  /** The stop of the course where the buses meet. */
  readonly at: number;
  readonly where: Stop;
  /** When the timetable has the driver there (seconds since the service day's midnight). */
  readonly dueSec: number;
}

/** A connection this far past its time is still the one asked about: the bus may be late. */
const STILL_ASKED_S = 5 * 60;
/** Farther ahead than this, Ève tells the connection's clock times, not minutes. */
export const CONNECTION_SOON_S = 45 * 60;

/** The connections of the day in driving order; one whose stop is not in the timetable is left out. */
export function dayConnections(legs: readonly AnswerLeg[]): DayConnection[] {
  return legs.flatMap((l, leg) => {
    const names = l.stops.map((s) => s.stop.name);
    return (l.connections ?? [])
      .flatMap((c): DayConnection[] => {
        const at = connectionStopIndex(l.stops, c, names);
        const stop = at !== null ? l.stops[at] : undefined;
        if (at === null || !stop) return [];
        return [{ c, key: `${l.course}:${at}:${c.line}:${c.trip ?? ""}:${c.at}`, leg, at, where: stop.stop, dueSec: stop.arrival }];
      })
      .sort((a, b) => a.at - b.at);
  });
}

/**
 * The connection the driver means. On the road, the first one not yet behind
 * the bus (`place`: course under way and next stop, or the course to come).
 * Without a place, the clock decides.
 */
export function nextConnection(all: readonly DayConnection[], nowSec: number, place: { readonly leg: number; readonly nextStop: number } | null): DayConnection | null {
  const ahead = place
    ? all.find((d) => d.leg > place.leg || (d.leg === place.leg && d.at >= place.nextStop))
    : all.find((d) => nowSec <= d.dueSec + STILL_ASKED_S);
  return ahead ?? null;
}

/** "17 h 10", as Ève says it. */
export function spoken(sec: number): string {
  const h = Math.floor(sec / 3600) % 24;
  const m = Math.floor((sec % 3600) / 60);
  return m === 0 ? `${h} heures` : `${h} h ${String(m).padStart(2, "0")}`;
}

function clockSec(clock: string): number {
  const [h, m] = clock.split(":");
  return Number(h) * 3600 + Number(m) * 60;
}

export const count = (n: number) => (n <= 1 ? "une minute" : `${n} minutes`);

const WHO: Record<ReturnType<typeof connectionRole>, string> = {
  driver: "C'est toi qui l'attends.",
  other: "Elle prend tes voyageurs.",
  unknown: "La feuille ne dit pas qui attend l'autre.",
};

export interface ConnectionQuestion {
  readonly c: Connection;
  readonly state: ConnectionState;
  readonly nowSec: number;
  /** When the driver will be at the stop: the timetable, plus how late the bus runs when known. */
  readonly mySec: number;
  /** The driver's bus is at the stop. */
  readonly there: boolean;
}

/** The answer, short enough for a driver at the wheel. Never an hour that neither the sheet nor the live feed gives. */
export function connectionAnswer({ c, state, nowSec, mySec, there }: ConnectionQuestion): string {
  const role = connectionRole(c);
  const mine = mySec - nowSec;
  const live = state.kind !== "due" && state.kind !== "unsure" && state.kind !== "none";
  if (!live && mine > CONNECTION_SOON_S) {
    const way = `${c.from ? `, qui vient de ${c.from}` : ""}${c.toward ? `, vers ${c.toward}` : ""}`;
    const time = c.time ? `, prévue à ${spoken(clockSec(c.time))}` : "";
    return `Ta prochaine correspondance est à ${spoken(clockSec(c.at))}, à ${c.stop} : la ${c.line}${way}${time}. ${WHO[role]}`;
  }
  const head = `Correspondance à ${c.stop}.`;
  const hers = state.kind === "coming" ? nowSec + state.minutes * 60 : state.kind === "due" && c.time ? clockSec(c.time) : null;
  if (there || mine < 60 || hers === null) return `${head} ${connectionVerdict(c, state).sentence}`;
  const bus = state.kind === "coming" ? `La ${c.line} y arrive dans ${count(state.minutes)}` : `La ${c.line} y est prévue à ${spoken(hers)}`;
  const me = `toi dans ${count(Math.round(mine / 60))}`;
  const blind = state.kind === "coming" ? "" : " Je n'ai pas sa position en direct.";
  return `${head} ${bus}, ${me}. ${compared(role, Math.round((hers - mySec) / 60))}${blind}`;
}

/** `gap`: minutes the other bus comes after the driver (negative: before). */
function compared(role: ReturnType<typeof connectionRole>, gap: number): string {
  if (gap === 0) return "Vous arrivez en même temps.";
  if (gap > 0) {
    if (role === "driver") return `Tu devras l'attendre environ ${count(gap)}.`;
    if (role === "other") return `Tu y seras avant elle, elle prendra tes voyageurs.`;
    return `Elle y sera ${count(gap)} après toi.`;
  }
  if (role === "driver") return "Elle y sera avant toi, tu ne devras pas l'attendre.";
  if (role === "other") return "Elle y sera avant toi : c'est elle qui t'attend.";
  return `Elle y sera ${count(-gap)} avant toi.`;
}
