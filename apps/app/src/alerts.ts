import { useEffect, useState } from "react";
import type { AlertFeed } from "@copibus/core";

/** The TEC notices change a few times a day; the server shares one read for 5 min. */
export const ALERTS_POLL_MS = 5 * 60_000;
const STORE_KEY = "copibus.alerts.v1";
/** A stored answer older than this is not shown: a notice may have ended. */
const STORE_MAX_AGE_MS = 12 * 3600_000;

interface Stored {
  readonly key: string;
  readonly savedAt: number;
  readonly feed: AlertFeed;
}

function readStored(key: string, nowMs: number): AlertFeed | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const s = raw ? (JSON.parse(raw) as Stored) : null;
    return s && s.key === key && nowMs - s.savedAt < STORE_MAX_AGE_MS && Array.isArray(s.feed?.alerts) ? s.feed : null;
  } catch {
    return null;
  }
}

function store(key: string, feed: AlertFeed): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({ key, savedAt: Date.now(), feed } satisfies Stored));
  } catch {
    // Full or blocked storage: the notices stay in memory only.
  }
}

/**
 * TEC disruption notices (diversions, works, moved stops, cancellations) of
 * these lines (GTFS route ids), asked from our own server. The last answer is
 * kept on the phone for a few hours, so a dead zone does not hide a diversion
 * seen at the depot. Null until a first answer or when nothing is known.
 */
export function useAlerts(routeIds: readonly string[], enabled = true): AlertFeed | null {
  const key = [...new Set(routeIds)].sort().join(",");
  const [got, setGot] = useState<{ key: string; feed: AlertFeed } | null>(null);
  useEffect(() => {
    if (!key || !enabled) return;
    let stop = false;
    const ask = async () => {
      // What was seen last (at the depot, with network) shows at once.
      await Promise.resolve();
      const kept = readStored(key, Date.now());
      if (kept && !stop) setGot((prev) => (prev?.key === key ? prev : { key, feed: kept }));
      try {
        const res = await fetch(`/api/alerts?routes=${encodeURIComponent(key)}`, { cache: "no-store" });
        const body: unknown = res.ok ? await res.json() : null;
        if (stop || !body || typeof body !== "object" || !Array.isArray((body as AlertFeed).alerts)) return;
        const feed = body as AlertFeed;
        setGot({ key, feed });
        store(key, feed);
      } catch {
        // No network: keep what is stored.
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), ALERTS_POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [key, enabled]);
  if (!key || !enabled) return null;
  return got?.key === key ? got.feed : null;
}

/** Epoch ms of a service-relative time on a service day (local time). */
export function serviceMs(ymd: string, sec: number): number {
  return new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)).getTime() + sec * 1000;
}
