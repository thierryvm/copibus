/**
 * Hours worked, to check against the pay slip.
 *
 * Mon planning gives three figures per day (« Synthèse »): TTE, the working
 * time; TD, the working time plus the parking premium; AMP, the span from
 * taking the service to its end. The depot's sheets give the first two as
 * « Temps de travail » and « Prime de stationnement ». This module only adds
 * them up: it never computes a working time itself, because the premium rule
 * on long waits is not known well enough (see the vault note on pay).
 */
import { isoWeekdayOfYmd } from "./serviceMask.ts";

/** "07:58" → 478; null when the text is not a length of time. */
export function durationMinutes(text: string | null | undefined): number | null {
  const m = typeof text === "string" ? /^(\d{1,2}):([0-5]\d)$/.exec(text.trim()) : null;
  if (!m) return null;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return minutes <= 24 * 60 ? minutes : null;
}

/** 478 → "7 h 58"; 2000 → "33 h 20". */
export function formatDuration(minutes: number): string {
  const sign = minutes < 0 ? "−" : "";
  const abs = Math.abs(Math.round(minutes));
  return `${sign}${Math.floor(abs / 60)} h ${String(abs % 60).padStart(2, "0")}`;
}

/** Minutes from start to end of a planning day ("05:48", "17:57" → 729); over midnight when the end is earlier. */
export function spanMinutes(start: string | null, end: string | null): number | null {
  const a = durationMinutes(start);
  let b = durationMinutes(end);
  if (a === null || b === null) return null;
  if (b < a) b += 24 * 60;
  return b - a;
}

function ymdOf(date: Date): string {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, "0")}${String(date.getUTCDate()).padStart(2, "0")}`;
}

function utc(ymd: string): Date {
  return new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
}

/** Easter Sunday (Gregorian calendar, anonymous algorithm). */
function easter(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

/** The ten legal public holidays of Belgium in a year, as YYYYMMDD. */
export function belgianHolidays(year: number): Set<string> {
  const e = easter(year).getTime();
  const after = (days: number) => ymdOf(new Date(e + days * 86_400_000));
  const fixed = ["0101", "0501", "0721", "0815", "1101", "1111", "1225"].map((md) => `${year}${md}`);
  return new Set([...fixed, after(1), after(39), after(50)]);
}

export function isSundayOrHoliday(ymd: string): boolean {
  return isoWeekdayOfYmd(ymd) === 7 || belgianHolidays(+ymd.slice(0, 4)).has(ymd);
}

/** Monday of the week of a date, as YYYYMMDD. */
export function weekStart(ymd: string): string {
  const d = utc(ymd);
  return ymdOf(new Date(d.getTime() - (isoWeekdayOfYmd(ymd) - 1) * 86_400_000));
}

/** Where a day's figures come from: the driver's own reading of Mon planning, or the version's sheet. */
export type HoursSource = "planning" | "sheet";

export interface DayHours {
  readonly ymd: string;
  readonly service: string;
  /** Span of the day from Mon planning, minutes. */
  readonly span: number | null;
  /** TTE, minutes. */
  readonly work: number | null;
  /** TD, minutes. */
  readonly duty: number | null;
  readonly source: HoursSource | null;
}

export interface HoursTotal {
  readonly days: number;
  /** Days with a service but without TTE: the total is short of them. */
  readonly missing: number;
  readonly work: number;
  readonly duty: number;
  /** TD − TTE, over the days that have both. */
  readonly premium: number;
  readonly span: number;
  /** Working time on Sundays and public holidays. */
  readonly sundayWork: number;
}

export function totalHours(days: readonly DayHours[]): HoursTotal {
  let work = 0;
  let duty = 0;
  let premium = 0;
  let span = 0;
  let sundayWork = 0;
  let missing = 0;
  for (const d of days) {
    if (d.work === null) missing += 1;
    else {
      work += d.work;
      if (isSundayOrHoliday(d.ymd)) sundayWork += d.work;
    }
    // TD falls back on TTE when only TTE is known, so the "with premium" total never drops a day.
    if (d.duty !== null) duty += d.duty;
    else if (d.work !== null) duty += d.work;
    if (d.duty !== null && d.work !== null) premium += d.duty - d.work;
    if (d.span !== null) span += d.span;
  }
  return { days: days.length, missing, work, duty, premium, span, sundayWork };
}

/** The days of one month ("202612"), grouped by week (Monday first), weeks in order. */
export function weeksOfMonth(days: readonly DayHours[], month: string): { monday: string; days: DayHours[] }[] {
  const weeks = new Map<string, DayHours[]>();
  for (const d of [...days].filter((x) => x.ymd.startsWith(month)).sort((a, b) => a.ymd.localeCompare(b.ymd))) {
    const monday = weekStart(d.ymd);
    weeks.set(monday, [...(weeks.get(monday) ?? []), d]);
  }
  return [...weeks].map(([monday, list]) => ({ monday, days: list }));
}
