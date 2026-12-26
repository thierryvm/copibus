import { BREATHER_MIN_S, dutyServices, feedCovers, formatClock, parseServiceTime, planDutyDay, type DutyVersion, type StopTime } from "@copibus/core";
import { NO_SERVICE, REGION, SERVICE_KEY_PREFIX, readStorage, savedOrPlannedService, savedVersionId, ymdToDate, type Network } from "./data.ts";
import { readPlanDay } from "./planning.ts";
import { shiftYmd } from "./ServiceCard.tsx";

/** What Copibus knows of one day to come. */
export type DayAhead =
  | { readonly kind: "off" }
  /** Neither a service nor a day off: that day is not in the driver's planning. */
  | { readonly kind: "unknown" }
  | {
      readonly kind: "duty";
      readonly service: string;
      /** "HH:MM", from the sheet, else from the planning. */
      readonly start: string | null;
      readonly place: string | null;
      /** Copibus has no sheet for that type of day. */
      readonly missing: boolean;
    };

/** How far ahead Ève looks: two weeks of planning, as the driver scans it. */
export const HORIZON_DAYS = 14;
export const dayName = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });

/** "06:05" → "6 h 05", as Ève says it. */
export const saidClock = (sec: number): string => formatClock(sec).replace(/^0/, "").replace(":", " h ");

/** "2 h 14", "9 minutes". */
export function saidLength(sec: number): string {
  const minutes = Math.floor(sec / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}` : `${minutes} minute${minutes > 1 ? "s" : ""}`;
}

/** One day to come, by the same rules as the week screen. */
export function dayAhead(versions: readonly DutyVersion[], network: Network, ymd: string): DayAhead {
  const planned = readPlanDay(ymd);
  const service = savedOrPlannedService(versions, dutyServices(versions), ymd);
  if (service === null) return (planned && "off" in planned) || readStorage(SERVICE_KEY_PREFIX + ymd) === NO_SERVICE ? { kind: "off" } : { kind: "unknown" };
  const plannedStart = planned && "service" in planned && planned.service === service ? planned.start : null;
  if (network.state !== "ok") return { kind: "duty", service, start: plannedStart, place: null, missing: false };
  const picked = versions.find((v) => v.service === service && v.id === savedVersionId(ymd))?.id ?? null;
  const plan = planDutyDay(versions, service, ymd, network.services, REGION, feedCovers(network.source, ymd), picked, network.packages);
  const first = plan.status === "ready" || plan.status === "no-timetable" ? plan.version.entries[0] : undefined;
  const missing = plan.status === "unselected" && plan.selection.status === "no-version";
  return { kind: "duty", service, start: first?.start ?? plannedStart, place: first?.place ?? null, missing };
}

/** The days after `today`, tomorrow first. */
export function daysAhead(versions: readonly DutyVersion[], network: Network, today: string): DayAhead[] {
  return Array.from({ length: HORIZON_DAYS }, (_, i) => dayAhead(versions, network, shiftYmd(today, i + 1)));
}

/** The next service, `days` being the days after `today`. A gap in the planning is told, never taken for a day off. */
export function nextDutySentence(days: readonly DayAhead[], today: string): string {
  const i = days.findIndex((d) => d.kind === "duty");
  const duty = days[i];
  if (duty?.kind !== "duty") {
    return days.every((d) => d.kind === "off")
      ? `Aucun service dans les ${days.length} prochains jours.`
      : "Je ne connais pas ton prochain service : ajoute ton planning avec le Scanner.";
  }
  const sure = days.slice(0, i).every((d) => d.kind === "off");
  const day = i === 0 ? "demain" : dayName.format(ymdToDate(shiftYmd(today, i + 1)));
  const start = duty.start ? `, début à ${saidClock(parseServiceTime(duty.start))}${duty.place ? `, à ${duty.place}` : ""}` : "";
  const sheet = duty.missing ? " Je n'ai pas encore la feuille de ce service pour ce type de jour." : "";
  return `${sure ? "Ton prochain service" : "Le prochain service que je connais"} : ${day}, le ${duty.service}${start}.${sheet}`;
}

/** A course of the day, with its rank among all the courses of the sheet. */
export interface RankedLeg {
  readonly rank: number;
  readonly stops: readonly StopTime[];
}

/**
 * The pause under way or the next one, from the timetable. Only between two
 * courses that follow each other on the sheet: a course missing from the
 * timetable must not be told as a pause.
 */
export function breakSentence(legs: readonly RankedLeg[], nowSec: number): string {
  let gap = false;
  for (const [i, leg] of legs.entries()) {
    const next = legs[i + 1];
    const from = leg.stops.at(-1)?.arrival;
    const to = next?.stops[0]?.departure;
    if (!next || from === undefined || to === undefined || to <= nowSec) continue;
    if (next.rank !== leg.rank + 1) {
      gap = true;
      continue;
    }
    if (to - from < BREATHER_MIN_S) continue;
    const under = nowSec >= from;
    const long = saidLength(to - Math.max(from, nowSec));
    return under
      ? `Il te reste ${long} avant ton départ de ${saidClock(to)}, trajet à vide compris s'il y en a un.`
      : `Prochaine pause à ${saidClock(from)} : ${long} avant ton départ de ${saidClock(to)}, trajet à vide compris s'il y en a un.`;
  }
  return gap ? "Une course de ta feuille manque dans les horaires du TEC : regarde ta pause sur ta feuille." : "Plus de vraie pause prévue entre tes courses aujourd'hui.";
}
