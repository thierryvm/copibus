/**
 * GET /api/alerts?routes=gr:tec:L0065-24185,… : the TEC disruption notices
 * (diversions, works, moved stops, cancelled trips) of those lines, from the
 * official GTFS-RT alert feed (Belgian Mobility, CC BY 4.0, ADR 0015).
 * The feed weighs 2 to 3 MB: one upstream call is parsed and shared by every
 * phone for CACHE_MS, and the CDN keeps each answer for a few minutes too.
 */
import { alertsForRoutes, parseGtfsRtAlerts, parseRoutesQuery, type AlertFeed } from "@copibus/core";
import type { RateLimiter } from "./rateLimit.ts";

export const BMC_ALERT_URL = "https://api-management-opendata-production.azure-api.net/api/gtfs/feed/tec/rt/alert";
export const ALERTS_CACHE_MS = 5 * 60_000;

export interface AlertsDeps {
  /** The Belgian Mobility key, sent when set (the feed also answers without it). */
  readonly key: string | undefined;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  readonly nowMs: () => number;
  readonly rateLimit: RateLimiter;
  readonly log: (line: string) => void;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

/** One shared, parsed feed per warm instance; a failed call is not cached. */
export function createAlertsHandler(deps: AlertsDeps): (request: Request) => Promise<Response> {
  let cached: { at: number; feed: Promise<AlertFeed> } | null = null;

  function feed(): Promise<AlertFeed> {
    const now = deps.nowMs();
    if (cached && now - cached.at < ALERTS_CACHE_MS) return cached.feed;
    const pending = (async () => {
      const headers: Record<string, string> = deps.key ? { "bmc-partner-key": deps.key } : {};
      const res = await deps.fetch(BMC_ALERT_URL, { headers, signal: AbortSignal.timeout(12_000) });
      if (!res.ok) throw new Error(`upstream ${res.status}`);
      return parseGtfsRtAlerts(await res.json());
    })();
    cached = { at: now, feed: pending };
    pending.catch(() => {
      if (cached?.feed === pending) cached = null;
    });
    return pending;
  }

  return async (request) => {
    if (request.method !== "GET") return json(405, { error: "method" }, { allow: "GET" });
    const url = new URL(request.url);
    const routes = parseRoutesQuery(url.searchParams.get("routes"));
    if (!routes) return json(400, { error: "routes" });
    const client = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const wait = deps.rateLimit(client, deps.nowMs());
    if (wait > 0) return json(429, { error: "rate" }, { "retry-after": String(wait) });
    try {
      const f = alertsForRoutes(await feed(), routes);
      return json(
        200,
        { ...f, source: "TEC via Belgian Mobility Company, CC BY 4.0" },
        { "cache-control": "public, max-age=60, s-maxage=180, stale-while-revalidate=300" },
      );
    } catch (e) {
      // Never log the key or the request headers: only what failed.
      deps.log(`alerts: ${e instanceof Error ? e.message : "error"}`);
      return json(502, { error: "upstream" });
    }
  };
}
