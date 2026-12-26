/**
 * What Ève answers about a whole day, today or to come: its pauses, first
 * departure, connections, buses and end. Everything comes from the sheet of
 * that very day and the TEC timetable; a sheet Copibus lacks, or a day the
 * timetable does not reach, is said, never filled in.
 */
import {
  BREATHER_MIN_S,
  dayConnections,
  displayStopName,
  dutyServices,
  feedCovers,
  parseServiceTime,
  planDutyDay,
  type DutyEntry,
  type DutyVersion,
  type EveQuestion,
} from "@copibus/core";
import { REGION, savedOrPlannedService, savedVersionId, ymdToDate, type Network } from "./data.ts";
import { cachedCourseMatches } from "./dayStatus.ts";
import { HORIZON_DAYS, dayAhead, dayName, saidClock, saidLength } from "./nextDuty.ts";
import { shiftYmd } from "./ServiceCard.tsx";

export type DaySheet = Extract<ReturnType<typeof readDay>, { status: "ready" }>;

/** The sheet of a service on a day, with its courses as the TEC runs them. */
export function readDay(versions: readonly DutyVersion[], network: Network, ymd: string, service: string) {
  if (network.state !== "ok") return { status: "no-network" } as const;
  const picked = versions.find((v) => v.service === service && v.id === savedVersionId(ymd))?.id ?? null;
  const plan = planDutyDay(versions, service, ymd, network.services, REGION, feedCovers(network.source, ymd), picked, network.packages);
  if (plan.status === "out-of-range") return { status: "too-far" } as const;
  if (plan.status !== "ready") return { status: plan.status === "no-timetable" ? "no-timetable" : "no-sheet" } as const;
  const { entries } = plan.version;
  const legs = cachedCourseMatches(plan.version, network.packages, plan.timetableYmd).flatMap((m, i) => {
    const course = entries[i]?.course;
    if (m?.status !== "found" || !course) return [];
    const rank = entries.slice(0, i).filter((e) => e.kind === "COM").length;
    return [{ entry: i, course, rank, line: m.pkg.route.short_name, routeId: m.pkg.route.id, tripId: m.trip.id, stops: m.trip.times, connections: entries[i]?.connections }];
  });
  return { status: "ready", entries, legs, links: dayConnections(legs), start: entries[0], end: entries.find((e) => e.kind === "end") } as const;
}

/** The day a question is about: the one named, else the next one with that service, else today or the next working day. */
export function askedDay(versions: readonly DutyVersion[], today: string, asked: { readonly ymd: string | null; readonly service: string | null }, todayOver: boolean): string {
  if (asked.ymd !== null) return asked.ymd;
  const services = dutyServices(versions);
  for (let i = todayOver ? 1 : 0; i <= HORIZON_DAYS; i++) {
    const ymd = shiftYmd(today, i);
    const service = savedOrPlannedService(versions, services, ymd);
    if (service !== null && (asked.service === null || service === asked.service)) return ymd;
  }
  return today;
}

/** "Demain", "Lundi 28 décembre". */
export function dayLabel(ymd: string, today: string): string {
  if (ymd === today) return "Aujourd'hui";
  if (ymd === shiftYmd(today, 1)) return "Demain";
  const name = dayName.format(ymdToDate(ymd));
  return name.charAt(0).toUpperCase() + name.slice(1);
}

interface Pause {
  readonly from: number;
  readonly to: number;
  /** The long one written on the sheet, away from the bus. */
  readonly split: boolean;
  /** An empty run has to fit in it. */
  readonly empty: boolean;
}

/** Every pause of the day, in order. `sure` is false when the arrival of a course is not known. */
export function dayPauses(entries: readonly DutyEntry[], legs: readonly { readonly entry: number; readonly stops: readonly { readonly arrival: number }[] }[]): { pauses: Pause[]; sure: boolean } {
  const pauses: Pause[] = [];
  let sure = true;
  for (const [i, e] of entries.entries()) {
    const next = entries[i + 1];
    if (!next) break;
    if (e.kind === "break") {
      pauses.push({ from: parseServiceTime(e.start), to: parseServiceTime(next.start), split: true, empty: false });
      continue;
    }
    if (e.kind !== "COM") continue;
    const after = entries.slice(i + 1).find((n) => n.kind !== "HLP");
    if (after?.kind !== "COM") continue;
    const from = legs.find((l) => l.entry === i)?.stops.at(-1)?.arrival;
    if (from === undefined) sure = false;
    else pauses.push({ from, to: parseServiceTime(after.start), split: false, empty: next.kind === "HLP" });
  }
  return { pauses: pauses.filter((p) => p.to - p.from >= BREATHER_MIN_S), sure };
}

const plural = (n: number, word: string): string => `${n} ${word}${n > 1 ? "s" : ""}`;

function pausesSentence(day: DaySheet): string {
  const { pauses, sure } = dayPauses(day.entries, day.legs);
  const split = pauses.filter((p) => p.split);
  const short = pauses.filter((p) => !p.split);
  const doubt = sure ? "" : " Il manque l'arrivée d'une course dans les horaires du TEC : vérifie sur ta feuille.";
  if (pauses.length === 0) return `aucune pause de 5 minutes ou plus.${doubt}`;
  const counts = [split.length > 0 ? plural(split.length, "coupure") : "", short.length > 0 ? `${plural(short.length, "pause")} entre deux courses` : ""].filter(Boolean).join(" et ");
  const long = split.map((p) => ` Coupure de ${saidClock(p.from)} à ${saidClock(p.to)}, ${saidLength(p.to - p.from)}.`).join("");
  const list = short.map((p) => `${saidLength(p.to - p.from)} à ${saidClock(p.from)}${p.empty ? ", trajet à vide compris" : ""}`).join(" ; ");
  return `${counts}.${long}${list ? ` ${short.length > 1 ? "Pauses" : "Pause"} : ${list}.` : ""}${doubt}`;
}

function busesSentence(day: DaySheet): string {
  const buses = day.entries.filter((e, i, all) => e.vehicle !== null && e.vehicle !== all.slice(0, i).findLast((b) => b.vehicle !== null)?.vehicle);
  const [first, ...others] = buses;
  if (!first) return "ta feuille ne donne pas de numéro de bus.";
  return `bus ${first.vehicle}${others.map((b) => `, puis ${b.vehicle} à ${saidClock(parseServiceTime(b.start))}, à ${b.place}`).join("")}${others.length === 0 ? " toute la journée" : ""}.`;
}

function connectionsSentence(day: DaySheet): string {
  if (day.links.length === 0) return "aucune correspondance notée sur ta feuille.";
  return `${plural(day.links.length, "correspondance")} : ${day.links.map((l) => `ligne ${l.c.line} à ${saidClock(l.dueSec)}, à ${displayStopName(l.where.name)}`).join(" ; ")}.`;
}

function detail(id: EveQuestion | null, day: DaySheet): string {
  const first = day.legs[0];
  const start = day.start ? `début à ${saidClock(parseServiceTime(day.start.start))}, à ${day.start.place}` : "";
  const end = day.end ? `fin à ${saidClock(parseServiceTime(day.end.start))}` : "";
  if (id === "break") return pausesSentence(day);
  if (id === "vehicle") return busesSentence(day);
  if (id === "connection") return connectionsSentence(day);
  if (id === "end") return day.end ? `${end}, à ${day.end.place}.` : "ta feuille ne donne pas l'heure de fin.";
  if (id === "departure") {
    const stop = first?.stops[0];
    return first && stop && first.rank === 0 ? `premier départ à ${saidClock(stop.departure)}, ligne ${first.line}, à ${displayStopName(stop.stop.name)}.` : "la première course de ta feuille manque dans les horaires du TEC.";
  }
  return `${[start, end].filter(Boolean).join(", ")}.`;
}

/** Ève's answer about one day. `service`: the one the driver named, else the day's own. */
export function dayAnswer(id: EveQuestion | null, versions: readonly DutyVersion[], network: Network, today: string, ymd: string, service: string | null): string {
  const label = dayLabel(ymd, today);
  if (id === "roadworks") return "Les travaux, je ne les vois que pour les courses d'aujourd'hui.";
  const known = dayAhead(versions, network, ymd);
  const own = known.kind === "duty" ? known.service : null;
  const wanted = service ?? own;
  if (wanted === null) return known.kind === "off" ? `${label}, pas de service prévu.` : `${label}, je ne sais pas si tu travailles : ce jour n'est pas dans ton planning.`;
  if (!versions.some((v) => v.service === wanted)) return `${label}, le ${wanted} : je n'ai pas la feuille de ce service.`;
  const other = wanted === own ? "" : own ? ` Attention, ton planning dit le ${own} ce jour-là.` : " Attention, ce service n'est pas dans ton planning ce jour-là.";
  const day = readDay(versions, network, ymd, wanted);
  if (day.status === "ready") return `${label}, le ${wanted} : ${detail(id, day)}${other}`;
  if (day.status === "no-network") return "Je n'arrive pas à charger tes horaires. Réessaie quand tu as du réseau.";
  if (day.status === "too-far") return `${label}, le ${wanted} : les horaires du TEC que j'ai ne vont pas jusque-là.${other}`;
  if (day.status === "no-timetable") return `${label}, le ${wanted} : ses courses ne sont pas dans les horaires du TEC ce jour-là. Regarde ta feuille.${other}`;
  return `${label}, le ${wanted} : je n'ai pas la feuille de ce service pour ce type de jour.${other}`;
}
