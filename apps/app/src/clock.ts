/** Seconds since local midnight of `ymd` (YYYYMMDD; service times can pass 24:00). */
export function secondsSinceMidnight(ymd: string, nowMs: number): number {
  const midnight = new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)).getTime();
  return (nowMs - midnight) / 1000;
}

/** Time of day to show for a service-relative clock, which can be negative (a later day) or past 24:00. */
export function wallClock(sec: number): number {
  const day = 24 * 3600;
  return ((Math.floor(sec) % day) + day) % day;
}
