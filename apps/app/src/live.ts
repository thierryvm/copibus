import { useEffect, useState } from "react";
import type { LiveFeed } from "@copibus/core";

/** How often the phone asks while a connection is near; the server shares one call for 20 s. */
export const LIVE_POLL_MS = 30_000;

/**
 * Live positions of the buses of these lines, asked from our own server (the
 * key never reaches the phone). Null until a first answer, and whenever the
 * network or the server fails: the card then shows the sheet alone.
 */
export function useLiveBuses(lines: readonly string[]): LiveFeed | null {
  const [feed, setFeed] = useState<LiveFeed | null>(null);
  const key = [...new Set(lines)].sort().join(",");
  useEffect(() => {
    if (!key) return;
    let stop = false;
    const ask = async () => {
      try {
        const res = await fetch(`/api/realtime?lines=${encodeURIComponent(key)}`, { cache: "no-store" });
        const body: unknown = res.ok ? await res.json() : null;
        if (!stop) setFeed(body && typeof body === "object" && Array.isArray((body as LiveFeed).vehicles) ? (body as LiveFeed) : null);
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
