/**
 * The driver's hours, day by day, from the plannings kept on this device.
 *
 * A day's TTE and TD come, in this order, from what the driver typed from Mon
 * planning's « Synthèse » (kept on this device, key copibus.hours.<ymd>), or
 * from the one version of the day's service whose start and end match the
 * planning. Nothing is guessed: a day with neither stays "à compléter".
 * Personal and dated: never in the repository.
 */
import { durationMinutes, isoWeekdayOfYmd, spanMinutes, versionDepot, type DayHours, type DutyVersion } from "@copibus/core";
import { readStorage, savedVersionId, writeStorage } from "./data.ts";
import { PLAN_KEY_PREFIX, readPlanDay } from "./planning.ts";

export const HOURS_KEY_PREFIX = "copibus.hours.";

export interface TypedHours {
  readonly work: string;
  readonly duty: string | null;
}

/**
 * A duration as the driver may type it on a normal keyboard: "7:53", "7h53",
 * "7.53", "753" or "0753" all give "07:53" (Thierry, 2026-12-20: the iPhone
 * number pad has no colon). The wheel of a time field already gives "07:53".
 * Null when it cannot be read.
 */
export function normalizeDuration(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, "");
  if (t === "") return null;
  const split = /^(\d{1,2})[:h.,](\d{2})$/.exec(t);
  const packed = /^(\d{1,2})(\d{2})$/.exec(t);
  const m = split ?? packed;
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min > 0)) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function readTypedHours(ymd: string): TypedHours | null {
  const raw = readStorage(HOURS_KEY_PREFIX + ymd);
  if (raw === null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v !== "object" || v === null) return null;
    const { work, duty } = v as Record<string, unknown>;
    if (typeof work !== "string" || durationMinutes(work) === null) return null;
    return { work, duty: typeof duty === "string" && durationMinutes(duty) !== null ? duty : null };
  } catch {
    return null;
  }
}

/** Saves TTE (and TD when given) for a day; null clears it. False when refused or unreadable. */
export function saveTypedHours(ymd: string, hours: { work: string; duty: string } | null): boolean {
  if (hours === null) return writeStorage(HOURS_KEY_PREFIX + ymd, null);
  const work = durationMinutes(normalizeDuration(hours.work));
  const duty = hours.duty.trim() === "" ? null : durationMinutes(normalizeDuration(hours.duty));
  if (work === null || (hours.duty.trim() !== "" && duty === null) || (duty !== null && duty < work)) return false;
  const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return writeStorage(HOURS_KEY_PREFIX + ymd, JSON.stringify({ work: hhmm(work), ...(duty === null ? {} : { duty: hhmm(duty) }) }));
}

function versionEnds(v: DutyVersion): { start: string | undefined; end: string | undefined } {
  return { start: v.entries[0]?.start, end: v.entries.at(-1)?.start };
}

/**
 * The version that gave this day's hours: the one chosen for the day, else the
 * only version of the service that runs that weekday, from the Banneux depot,
 * and starts and ends at the planning's hours. Null when none or several fit.
 */
export function versionForHours(versions: readonly DutyVersion[], ymd: string, service: string, start: string | null, end: string | null): DutyVersion | null {
  const chosen = savedVersionId(ymd);
  const byId = chosen ? versions.find((v) => v.id === chosen && v.service === service) : undefined;
  if (byId) return byId;
  if (!start || !end) return null;
  const weekday = isoWeekdayOfYmd(ymd);
  // Mon planning's hours are those of the Banneux depot (sheets from Sprimont start earlier and end later).
  const depot = "Banneux";
  const fits = versions.filter((v) => {
    const ends = versionEnds(v);
    return v.service === service && v.days.includes(weekday) && versionDepot(v) === depot && ends.start === start && ends.end === end && v.workTime !== undefined;
  });
  // Holiday and Sunday versions can be twins (201-NT7 and 201-NT7-FE): same hours, one answer.
  const distinct = new Map(fits.map((v) => [`${v.workTime}|${v.dutyTime ?? ""}`, v]));
  return distinct.size === 1 ? (fits[0] ?? null) : null;
}

/** One day's hours, or null when the planning has no service that day. */
export function dayHours(versions: readonly DutyVersion[], ymd: string): DayHours | null {
  const plan = readPlanDay(ymd);
  if (plan === null || !("service" in plan)) return null;
  const span = spanMinutes(plan.start, plan.end);
  const typed = readTypedHours(ymd);
  if (typed) {
    return { ymd, service: plan.service, span, work: durationMinutes(typed.work), duty: durationMinutes(typed.duty), source: "planning" };
  }
  const v = versionForHours(versions, ymd, plan.service, plan.start, plan.end);
  if (v?.workTime) return { ymd, service: plan.service, span, work: durationMinutes(v.workTime), duty: durationMinutes(v.dutyTime), source: "sheet" };
  return { ymd, service: plan.service, span, work: null, duty: null, source: null };
}

/** Every planned working day kept on this device, oldest first. */
export function allDayHours(keys: readonly string[], versions: readonly DutyVersion[]): DayHours[] {
  return keys
    .filter((k) => k.startsWith(PLAN_KEY_PREFIX) && /^\d{8}$/.test(k.slice(PLAN_KEY_PREFIX.length)))
    .map((k) => k.slice(PLAN_KEY_PREFIX.length))
    .sort()
    .flatMap((ymd) => {
      const d = dayHours(versions, ymd);
      return d ? [d] : [];
    });
}

