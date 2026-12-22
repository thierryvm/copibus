import { useEffect, useState } from "react";
import { previousServiceDate, toServiceDate } from "@copibus/core";
import { driveUnderWay } from "./driveSession.ts";
import { readPlanDay, type PlanDay } from "./planning.ts";
import { NIGHT_END_HOUR, watchClock } from "./useToday.ts";

/** A bus running late: a service that ends after midnight stays on screen this long after its end. */
const LATE_MIN = 60;
const DAY_MIN = 24 * 60;

/** Minutes after midnight at which a planned service ends the next day ("00:40" or "24:40"), or null. */
function endAfterMidnight(day: PlanDay | null): number | null {
  if (!day || !("service" in day) || !day.start || !day.end) return null;
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const start = minutes(day.start);
  const end = minutes(day.end);
  if (end >= DAY_MIN) return end - DAY_MIN;
  return end < start ? end : null;
}

/**
 * The service day the driver is in: the calendar day, from midnight on. In
 * the night it is still yesterday only when yesterday's work really goes on:
 * a drive under way, or a planned service that ends after midnight. (Until
 * 2026-12-22 every night showed yesterday until 03:00, service over or not.)
 */
export function serviceDay(now: Date): string {
  const today = toServiceDate(now);
  if (now.getHours() >= NIGHT_END_HOUR) return today;
  const yesterday = previousServiceDate(today);
  if (driveUnderWay(yesterday, now.getTime())) return yesterday;
  const end = endAfterMidnight(readPlanDay(yesterday));
  return end !== null && now.getHours() * 60 + now.getMinutes() < end + LATE_MIN ? yesterday : today;
}

/**
 * The day the driver picked on the strip, or null. Once the day has changed,
 * a pick that is now in the past is dropped: an app left open overnight must
 * open on today, not on the day looked at last evening.
 */
export function dayStillPicked(picked: { readonly ymd: string | null; readonly on: string }, today: string): string | null {
  return picked.ymd !== null && picked.on !== today && picked.ymd < today ? null : picked.ymd;
}

/** The service day, followed while the app stays open and when it comes back to the front. */
export function useServiceDay(): string {
  const [, setDay] = useState(() => serviceDay(new Date()));
  useEffect(() => watchClock(() => setDay(serviceDay(new Date()))), []);
  // Read again at each render: closing a drive after midnight changes the day at once.
  return serviceDay(new Date());
}
