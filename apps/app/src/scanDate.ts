/**
 * Which day a scanned sheet belongs to. "Mon planning" shows weekdays, not the
 * school period: the date is found by comparing the courses read with the TEC
 * timetable, and the day type then comes from the TEC calendar of that date.
 */
import {
  dayCodeOn,
  findCourseTrip,
  formatClock,
  isoWeekdayOfYmd,
  parseServiceTime,
  stopLabel,
  suggestDayCode,
  type DayCode,
  type IsoWeekday,
  type LinePackage,
  type ScanDay,
  type ScanEntry,
  type Service,
} from "@copibus/core";
import { REGION, clock } from "./data.ts";
import { readPlanDay } from "./planning.ts";
import { shiftYmd } from "./ServiceCard.tsx";

/** Days looked at around today: a capture is of a recent day or of one coming up. */
const DAYS_BACK = 7;
const DAYS_AHEAD = 21;

function minutesToClock(min: number): string {
  return `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** One course of the reading compared with the TEC timetable of the chosen date. */
export function compareWithTec(task: ScanEntry, packages: readonly LinePackage[], ymd: string): { ok: boolean; text: string } | null {
  if (task.type !== "COM" || !task.course) return null;
  let start: number | undefined;
  try {
    start = parseServiceTime(task.start);
  } catch {
    start = undefined;
  }
  const match = findCourseTrip(packages, task.course, ymd, start);
  switch (match.status) {
    case "found": {
      const first = match.trip.times[0];
      const last = match.trip.times.at(-1);
      if (!first || !last) return { ok: false, text: "Course TEC sans arrêts." };
      if (!match.departsAtStart) return { ok: false, text: `Le TEC la fait partir à ${formatClock(first.departure)}, la capture dit ${clock(task.start)}.` };
      const arrival = formatClock(last.arrival);
      const expected = task.durationMin === null || start === undefined ? null : minutesToClock(Math.round(start / 60) + task.durationMin);
      if (expected !== null && expected !== arrival) {
        return { ok: false, text: `Départ identique ; arrivée TEC ${arrival}, la capture donne ${expected}.` };
      }
      return { ok: true, text: `Identique au TEC : ${stopLabel(first.stop)} → ${stopLabel(last.stop)}, arrivée ${arrival}.` };
    }
    case "invalid-course":
      return { ok: false, text: `« ${task.course} » n'est pas un numéro de course lisible.` };
    case "unknown-line":
      return { ok: false, text: `La ligne ${match.line} n'est pas dans Copibus.` };
    case "none":
      return { ok: false, text: "Aucune course de ce numéro ne roule ce jour-là au TEC : vérifie la date ou le chiffre." };
    case "ambiguous":
      return { ok: false, text: `${match.count} courses TEC portent ce numéro ce jour-là : Copibus ne choisit pas.` };
  }
}

/** The day type of a date from the TEC calendar; the weekdays alone decide only when the calendar cannot. */
export function dayCodeFor(services: readonly Service[], ymd: string, days: readonly IsoWeekday[]): DayCode {
  const day = dayCodeOn(services, ymd, REGION);
  return day.status === "known" ? day.code : suggestDayCode(days);
}

/**
 * The date whose TEC timetable agrees best with the courses read. Between
 * equals: a day the driver's planning gives to this service, then the nearest
 * one, today first.
 */
export function guessScanDate(
  day: ScanDay,
  service: string,
  days: readonly IsoWeekday[],
  today: string,
  network: { readonly services: readonly Service[]; readonly packages: readonly LinePackage[] },
): string {
  const offsets = Array.from({ length: DAYS_BACK + DAYS_AHEAD + 1 }, (_, i) => i - DAYS_BACK).sort((a, b) => Math.abs(a) - Math.abs(b) || b - a);
  let best = today;
  let bestScore = -1;
  for (const offset of offsets) {
    const ymd = shiftYmd(today, offset);
    if (days.length > 0 && !days.includes(isoWeekdayOfYmd(ymd))) continue;
    if (dayCodeOn(network.services, ymd, REGION).status !== "known") continue;
    const same = day.tasks.filter((t) => compareWithTec(t, network.packages, ymd)?.ok).length;
    const plan = readPlanDay(ymd);
    const planned = plan !== null && "service" in plan && plan.service === service;
    const score = same * 2 + (planned ? 1 : 0);
    if (score > bestScore) {
      best = ymd;
      bestScore = score;
    }
  }
  return best;
}
