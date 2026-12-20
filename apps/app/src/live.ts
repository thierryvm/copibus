import { useEffect, useState } from "react";
import type { LiveFeed } from "@copibus/core";

/** How often the phone asks while a connection is near; the server shares one call for 20 s. */
export const LIVE_POLL_MS = 30_000;

/**
 * Live positions of the buses of these lines, asked from our own server (the
 * key never reaches the phone). Null until a first answer, and whenever the
 * network or the server fails: the card then shows the sheet alone.
 */
export interface LiveFeeds {
  readonly now: LiveFeed;
  /** The answer before this one, to see which way each bus moves. */
  readonly before: LiveFeed | null;
}

export function useLiveBuses(lines: readonly string[]): LiveFeeds | null {
  const [feed, setFeed] = useState<LiveFeeds | null>(null);
  const key = [...new Set(lines)].sort().join(",");
  useEffect(() => {
    if (!key) return;
    let stop = false;
    const ask = async () => {
      try {
        const res = await fetch(`/api/realtime?lines=${encodeURIComponent(key)}`, { cache: "no-store" });
        const body: unknown = res.ok ? await res.json() : null;
        const next = body && typeof body === "object" && Array.isArray((body as LiveFeed).vehicles) ? (body as LiveFeed) : null;
        // A failed call keeps nothing: an old position must not pass for a live one.
        if (!stop) setFeed((prev) => (next ? { now: next, before: prev && prev.now.at !== next.at ? prev.now : (prev?.before ?? null) } : null));
      } catch {
        if (!stop) setFeed(null);
      }
    };
    void ask();
    const timer = setInterval(() => void ask(), LIVE_POLL_MS);
    return () => {
      stop = true;
      clearInterval(timer);
      setFeed(null);
    };
  }, [key]);
  return key ? feed : null;
}
