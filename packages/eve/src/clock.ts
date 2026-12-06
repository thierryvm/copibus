/** Local wall-clock time in Brussels, where every TEC service runs. */
export interface LocalNow {
  /** Service date "YYYYMMDD". */
  readonly ymd: string;
  /** Seconds since local midnight. */
  readonly seconds: number;
}

const FORMAT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Brussels",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function brusselsNow(date: Date): LocalNow {
  const parts = Object.fromEntries(FORMAT.formatToParts(date).map((p) => [p.type, p.value]));
  const n = (k: string) => Number(parts[k] ?? 0);
  return { ymd: `${parts.year}${parts.month}${parts.day}`, seconds: n("hour") * 3600 + n("minute") * 60 + n("second") };
}

/** "HH:MM" (hours may exceed 23) to seconds. */
export function clockSeconds(hhmm: string): number {
  const [h, m] = hhmm.split(":");
  return Number(h) * 3600 + Number(m) * 60;
}

/** "YYYYMMDD" shifted by `days`. */
export function addDays(ymd: string, days: number): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8)) + days));
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}

const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** "lundi 7/12". */
export function frenchDay(ymd: string): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()}/${d.getUTCMonth() + 1}`;
}
