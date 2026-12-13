/**
 * Vercel entry (bundled to api/_realtime.mjs by `pnpm --filter @copibus/eve bundle`).
 * The Belgian Mobility key is the BMC_API_KEY environment variable (never in git).
 */
import { createRateLimiter } from "./rateLimit.ts";
import { createRealtimeHandler } from "./realtime.ts";

// The phone asks every 30 s while a connection is near: 30 a minute is ample.
const rateLimit = createRateLimiter({ limit: 30, windowMs: 60_000, maxClients: 5_000 });

const handle = createRealtimeHandler({
  key: process.env.BMC_API_KEY,
  fetch: (url, init) => fetch(url, init),
  nowMs: () => Date.now(),
  rateLimit,
  log: (line) => console.log(line),
});

export default {
  fetch(request: Request): Promise<Response> {
    return handle(request);
  },
};
