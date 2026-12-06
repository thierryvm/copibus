const DAY_MS = 24 * 3600 * 1000;

/**
 * Seconds since local midnight of `ymd` (YYYYMMDD; service times can pass 24:00).
 * Counted as whole calendar days plus the local time of day, so a day with a
 * daylight-saving change (23 or 25 hours long) still matches the printed timetable.
 */
export function secondsSinceMidnight(ymd: string, nowMs: number): number {
  const now = new Date(nowMs);
  const days = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8))) / DAY_MS);
  return days * 24 * 3600 + now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000;
}

/** Time of day to show for a service-relative clock, which can be negative (a later day) or past 24:00. */
export function wallClock(sec: number): number {
  const day = 24 * 3600;
  return ((Math.floor(sec) % day) + day) % day;
}
