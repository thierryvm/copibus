import { useEffect, useState } from "react";

/** Milliseconds until the next local midnight (plus a small margin). */
function msUntilMidnight(now: Date): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime() + 1000;
}

/** Current date, refreshed at local midnight so a PWA left open shows the right day. */
export function useToday(): Date {
  const [today, setToday] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setToday(new Date()), msUntilMidnight(today));
    const onVisible = () => {
      if (document.visibilityState === "visible" && new Date().toDateString() !== today.toDateString()) {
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
