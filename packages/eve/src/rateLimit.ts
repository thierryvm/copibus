/**
 * Fixed-window request counter per client, kept in the memory of one function
 * instance. It does not replace a platform firewall (each instance counts on
 * its own), but it caps how fast one client can make a warm instance work.
 */
export interface RateLimitOptions {
  /** Requests allowed per window and per client. */
  readonly limit: number;
  readonly windowMs: number;
  /**
   * Clients remembered at most. Expired windows are dropped first; when every
   * remembered window is still running, a new client is told to wait instead of
   * evicting someone, so a throttled source cannot reset itself by flooding.
   */
  readonly maxClients: number;
}

/** Returns 0 when the request may go on, otherwise the seconds to wait. */
export type RateLimiter = (client: string, nowMs: number) => number;

export function createRateLimiter({ limit, windowMs, maxClients }: RateLimitOptions): RateLimiter {
  const windows = new Map<string, { start: number; count: number }>();
  return (client, nowMs) => {
    const current = windows.get(client);
    if (!current || nowMs - current.start >= windowMs) {
      windows.delete(client);
      if (windows.size >= maxClients) {
        // Windows are kept in start order, so expired ones sit at the front.
        for (const [key, w] of windows) {
          if (nowMs - w.start < windowMs) break;
          windows.delete(key);
        }
      }
      if (windows.size >= maxClients) {
        const oldest = windows.values().next();
        const ends = oldest.done ? nowMs + windowMs : oldest.value.start + windowMs;
        return Math.max(1, Math.ceil((ends - nowMs) / 1000));
      }
      windows.set(client, { start: nowMs, count: 1 });
      return 0;
    }
    current.count += 1;
    if (current.count <= limit) return 0;
    return Math.max(1, Math.ceil((current.start + windowMs - nowMs) / 1000));
  };
}

/**
 * The caller's address as the platform reports it. On Vercel these headers
 * are set by the edge network, not by the client. Behind any other proxy a
 * client could forge them: review this before reusing it elsewhere.
 */
export function clientAddress(headers: Headers): string {
  const forwarded = headers.get("x-vercel-forwarded-for") ?? headers.get("x-forwarded-for") ?? headers.get("x-real-ip");
  return forwarded?.split(",")[0]?.trim().slice(0, 64) || "unknown";
}
