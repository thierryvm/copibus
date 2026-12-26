import { useEffect, useState } from "react";
import { parseLinePackage, parseNetworkIndex, tripKey, type FeedHistory, type LinePackage, type LiveFeed, type LiveVehicle } from "@copibus/core";
import { fetchJson, withRetry } from "./data.ts";

/** How often the phone asks while the driving map shows the buses, or a connection is near; the server shares one call for 20 s. */
export const LIVE_POLL_MS = 30_000;

/**
 * Live positions of the buses of these lines, asked from our own server (the
 * key never reaches the phone). Null until a first answer, and whenever the
 * network or the server fails: the card then shows the sheet alone.
 */
export function useLiveBuses(lines: readonly string[]): FeedHistory | null {
  const [feed, setFeed] = useState<FeedHistory | null>(null);
  const key = [...new Set(lines)].sort().join(",");
  useEffect(() => {
    if (!key) return;
    let stop = false;
    // Kept through failed calls: where each trip was last seen, for a bus that ends its trip and leaves the feed.
    const last = new Map<string, LiveVehicle>();
    const ask = async () => {
      // Screen off or another app in front: nobody looks, nothing is asked.
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/realtime?lines=${encodeURIComponent(key)}`, { cache: "no-store" });
        const body: unknown = res.ok ? await res.json() : null;
        const next = body && typeof body === "object" && Array.isArray((body as LiveFeed).vehicles) ? (body as LiveFeed) : null;
        // A failed call keeps nothing: an old position must not pass for a live one.
        for (const v of next?.vehicles ?? []) if (v.trip) last.set(tripKey(v.trip), v);
        if (!stop) setFeed((prev) => (next ? { now: next, last, before: prev && prev.now.at !== next.at ? prev.now : (prev?.before ?? null) } : null));
      } catch {
        if (!stop) setFeed(null);
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), LIVE_POLL_MS);
    const back = () => void ask();
    document.addEventListener("visibilitychange", back);
    return () => {
      stop = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      setFeed(null);
    };
  }, [key]);
  return key ? feed : null;
}

/**
 * Timetables of the lines met at a connection (the depot's and the colleagues'),
 * to know which trip of the live feed is the one the sheet names. Null while
 * loading; empty when they cannot be read, and the sheet's times then stand alone.
 */
export function usePartnerLines(lines: readonly string[]): readonly LinePackage[] | null {
  const key = [...new Set(lines)].sort().join(",");
  const [loaded, setLoaded] = useState<{ key: string; packages: readonly LinePackage[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    let stop = false;
    (async () => {
      const index = parseNetworkIndex(await withRetry(() => fetchJson("index.json")));
      const wanted = new Set(key.split(","));
      const entries = [...index.lines, ...(index.partners ?? []), ...(index.neighbours ?? [])].filter((l) => wanted.has(l.short_name));
      return Promise.all(entries.map(async (l) => parseLinePackage(await withRetry(() => fetchJson(l.file)))));
    })()
      .then((packages) => !stop && setLoaded({ key, packages }))
      .catch(() => !stop && setLoaded({ key, packages: [] }));
    return () => {
      stop = true;
    };
  }, [key]);
  return loaded?.key === key ? loaded.packages : null;
}
