import { useEffect, useState } from "react";

/** Hour (local) until which the previous service day's night trips are shown. */
export const NIGHT_END_HOUR = 3;

const CHECK_MS = 30_000;

/**
 * Calls `check` regularly and each time the app comes back to the front. A
 * phone freezes the timers of an app in the background, so one long timer
 * set for midnight cannot be trusted.
 */
export function watchClock(check: () => void): () => void {
  const id = window.setInterval(check, CHECK_MS);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("pageshow", check);
  window.addEventListener("focus", check);
  return () => {
    window.clearInterval(id);
    document.removeEventListener("visibilitychange", check);
    window.removeEventListener("pageshow", check);
    window.removeEventListener("focus", check);
  };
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
  useEffect(
    () =>
      watchClock(() => {
        const now = new Date();
        setToday((prev) => (phaseKey(prev) === phaseKey(now) ? prev : now));
      }),
    [],
  );
  return today;
}
