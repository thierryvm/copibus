/**
 * Service sheet "Obs" field: "<sign code>|<day mask>".
 * The mask has seven positions, Monday (1) to Sunday (7); "*" marks a day off.
 * Example: "401|12*45**" runs Monday, Tuesday, Thursday and Friday.
 */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface ServiceObs {
  readonly signCode: string;
  readonly days: readonly IsoWeekday[];
}

const MASK = /^[1*][2*][3*][4*][5*][6*][7*]$/;

export function parseDayMask(mask: string): IsoWeekday[] {
  if (!MASK.test(mask)) {
    throw new RangeError(`Invalid day mask: "${mask}"`);
  }
  const days: IsoWeekday[] = [];
  for (let i = 0; i < 7; i++) {
    if (mask[i] !== "*") days.push((i + 1) as IsoWeekday);
  }
  return days;
}

/** Inverse of parseDayMask: [1, 2, 4, 5] gives "12*45**", the form printed on the sheet. */
export function formatDayMask(days: readonly IsoWeekday[]): string {
  let mask = "";
  for (let i = 1; i <= 7; i++) mask += days.includes(i as IsoWeekday) ? String(i) : "*";
  return mask;
}

/**
 * The mask as the depot's sheets print it: trailing days off are dropped, but
 * never below five positions. [1, 2, 4, 5] gives "12*45", [3] gives "**3**",
 * [7] gives "******7".
 */
export function sheetDayMask(days: readonly IsoWeekday[]): string {
  const full = formatDayMask(days);
  const trimmed = full.replace(/\*+$/, "");
  return trimmed.length >= 5 ? trimmed : full.slice(0, 5);
}

/**
 * The mask of a service version as its sheet prints it. A public-holiday
 * version (day code FE) runs on holidays, whatever weekday they fall on: the
 * sheet marks that with an 8 in eighth place, never as every weekday.
 */
export function versionDayMask(version: { readonly days: readonly IsoWeekday[]; readonly dayCode: string }): string {
  return version.dayCode === "FE" ? "*******8" : sheetDayMask(version.days);
}

const SHORT_DAY_NAMES = ["lu", "ma", "me", "je", "ve", "sa", "di"] as const;

/** French short names of the days, in weekday order: [1, 2, 4, 5] gives "lu ma je ve". */
export function dayNames(days: readonly IsoWeekday[]): string {
  return SHORT_DAY_NAMES.filter((_, i) => days.includes((i + 1) as IsoWeekday)).join(" ");
}

const FULL_DAY_NAMES: Readonly<Record<IsoWeekday, string>> = {
  1: "lundi", 2: "mardi", 3: "mercredi", 4: "jeudi", 5: "vendredi", 6: "samedi", 7: "dimanche",
};
const SHORT_DAY_NAME: Readonly<Record<IsoWeekday, string>> = {
  1: "lu", 2: "ma", 3: "me", 4: "je", 5: "ve", 6: "sa", 7: "di",
};

/**
 * Days written for a reader rather than as the sheet's mask: a single day gets its full
 * name ("dimanche"), a run of three days or more is collapsed ("lu à ve"), other sets
 * use short names ("lu ma je ve").
 */
export function readableDays(days: readonly IsoWeekday[]): string {
  const sorted = [...new Set(days)].sort((x, y) => x - y);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) return "aucun jour";
  if (sorted.length === 7) return "tous les jours";
  if (sorted.length === 1) return FULL_DAY_NAMES[first];
  if (sorted.length >= 3 && last - first === sorted.length - 1) {
    return `${SHORT_DAY_NAME[first]} à ${SHORT_DAY_NAME[last]}`;
  }
  return dayNames(sorted);
}

export function parseObs(obs: string): ServiceObs {
  const parts = obs.split("|").map((part) => part.trim());
  const [signCode, mask] = parts;
  if (parts.length !== 2 || !signCode || !mask) {
    throw new RangeError(`Invalid Obs field: "${obs}"`);
  }
  return { signCode, days: parseDayMask(mask) };
}

/**
 * ISO weekday of a Date, read in the device's local time zone (1 = Monday ... 7 = Sunday).
 * Prefer isoWeekdayOfYmd when the calendar date is already known: it does not depend on the time zone.
 */
export function isoWeekday(date: Date): IsoWeekday {
  const day = date.getDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

const YMD = /^(\d{4})(\d{2})(\d{2})$/;

/** ISO weekday of a "YYYYMMDD" calendar date, independent of the time zone. */
export function isoWeekdayOfYmd(ymd: string): IsoWeekday {
  const match = YMD.exec(ymd);
  if (!match) throw new RangeError(`Invalid date: "${ymd}"`);
  const [, y, m, d] = match;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (date.getUTCDate() !== Number(d) || date.getUTCMonth() !== Number(m) - 1) {
    throw new RangeError(`Invalid date: "${ymd}"`);
  }
  const day = date.getUTCDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

export function runsOn(days: readonly IsoWeekday[], date: Date): boolean {
  return days.includes(isoWeekday(date));
}
