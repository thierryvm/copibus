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

export function parseObs(obs: string): ServiceObs {
  const parts = obs.split("|");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new RangeError(`Invalid Obs field: "${obs}"`);
  }
  return { signCode: parts[0].trim(), days: parseDayMask(parts[1].trim()) };
}

/** ISO weekday of a calendar date, read in local time (1 = Monday ... 7 = Sunday). */
export function isoWeekday(date: Date): IsoWeekday {
  const day = date.getDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

export function runsOn(days: readonly IsoWeekday[], date: Date): boolean {
  return days.includes(isoWeekday(date));
}
