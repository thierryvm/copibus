import { useEffect, useState } from "react";

/** Hour (local) until which the previous service day's night trips are shown. */
export const NIGHT_END_HOUR = 3;

/** Milliseconds until the next boundary that changes what the app shows: local midnight or 03:00. */
function msUntilNextBoundary(now: Date): number {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const nightEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), NIGHT_END_HOUR);
  const next = now < nightEnd ? nightEnd : midnight;
  return next.getTime() - now.getTime() + 1000;
}

/** Date plus whether we are still in the night after the previous service day. */
function phaseKey(d: Date): string {
  return `${d.toDateString()}|${d.getHours() < NIGHT_END_HOUR ? "night" : "day"}`;
}

/**
 * Current date, refreshed at local midnight and at 03:00 so a PWA left open
 * shows the right day and drops last night's trips on time.
 */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setToday(new Date()), msUntilNextBoundary(today));
    const onVisible = () => {
      if (document.visibilityState === "visible" && phaseKey(new Date()) !== phaseKey(today)) {
        setToday(new Date());
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [today]);
  return today;
}
