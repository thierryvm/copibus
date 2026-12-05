/**
 * GTFS times are "HH:MM:SS" counted from noon minus 12h of the service day,
 * so they can exceed 24:00:00 for trips running past midnight (two-digit hours at most).
 */
const GTFS_TIME = /^(\d{1,2}):([0-5]\d)(?::([0-5]\d))?$/;

/** Parse a GTFS (or "HH:MM") time into seconds since the start of the service day. */
export function parseServiceTime(value: string): number {
  const match = GTFS_TIME.exec(value.trim());
  if (!match) {
    throw new RangeError(`Invalid service time: "${value}"`);
  }
  const [, h, m, s] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s ?? 0);
}

/** Format seconds since the start of the service day as a wall clock "HH:MM" (wraps past midnight). */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError(`Invalid seconds: ${seconds}`);
  }
  const minutes = Math.floor(seconds / 60);
  const h = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
