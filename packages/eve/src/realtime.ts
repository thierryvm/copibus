/**
 * GET /api/realtime?lines=727,165 : live positions of the buses of those lines
 * (SIRI Vehicle Monitoring, ADR 0005). The Belgian Mobility key stays on the
 * server (ADR 0002): one upstream call is shared by every phone for CACHE_MS,
 * and the CDN keeps each answer for as long, so the daily quota is never near.
 */
import { parseLinesQuery, parseVehicleMonitoring, type LiveFeed } from "@copibus/core";
import type { RateLimiter } from "./rateLimit.ts";

export const BMC_VM_URL = "https://api-management-opendata-production.azure-api.net/api/siri/feed/tec/vehicle-monitoring?format=json";
export const CACHE_MS = 20_000;

export interface RealtimeDeps {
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

/** One shared feed per warm instance; a failed call is not cached. */
export function createRealtimeHandler(deps: RealtimeDeps): (request: Request) => Promise<Response> {
  let cached: { at: number; feed: Promise<LiveFeed> } | null = null;

  function feed(): Promise<LiveFeed> {
    const now = deps.nowMs();
    if (cached && now - cached.at < CACHE_MS) return cached.feed;
    const pending = (async () => {
      const res = await deps.fetch(BMC_VM_URL, { headers: { "bmc-partner-key": deps.key ?? "" }, signal: AbortSignal.timeout(8_000) });
      if (!res.ok) throw new Error(`upstream ${res.status}`);
      return parseVehicleMonitoring(await res.json());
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
    const lines = parseLinesQuery(url.searchParams.get("lines"));
    if (!lines) return json(400, { error: "lines" });
    if (!deps.key) return json(503, { error: "not-configured" });
    const client = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const wait = deps.rateLimit(client, deps.nowMs());
    if (wait > 0) return json(429, { error: "rate" }, { "retry-after": String(wait) });
    try {
      const f = await feed();
      const wanted = new Set(lines);
      const vehicles = f.vehicles.filter((v) => wanted.has(v.line));
      return json(
        200,
        { at: f.at, vehicles, source: "TEC via Belgian Mobility Company, CC BY 4.0" },
        { "cache-control": "public, max-age=0, s-maxage=20, stale-while-revalidate=20" },
      );
    } catch (e) {
      // Never log the key or the request headers: only what failed.
      deps.log(`realtime: ${e instanceof Error ? e.message : "error"}`);
      return json(502, { error: "upstream" });
    }
  };
}
