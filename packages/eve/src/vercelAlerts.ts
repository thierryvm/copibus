/**
 * Vercel entry (bundled to api/_alerts.mjs by `pnpm --filter @copibus/eve bundle`).
 * The Belgian Mobility key is the BMC_API_KEY environment variable (never in git).
 */
import { createRateLimiter } from "./rateLimit.ts";
import { createAlertsHandler } from "./alerts.ts";

// The phone asks when a day opens and every few minutes while driving.
const rateLimit = createRateLimiter({ limit: 20, windowMs: 60_000, maxClients: 5_000 });

const handle = createAlertsHandler({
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
