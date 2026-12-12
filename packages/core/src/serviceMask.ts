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

const SHORT_DAY_NAMES = ["lu", "ma", "me", "je", "ve", "sa", "di"] as const;

/** French short names of the days, in weekday order: [1, 2, 4, 5] gives "lu ma je ve". */
export function dayNames(days: readonly IsoWeekday[]): string {
  return SHORT_DAY_NAMES.filter((_, i) => days.includes((i + 1) as IsoWeekday)).join(" ");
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
