/**
 * Vercel entry (bundled to api/_nav.mjs by `pnpm --filter @copibus/eve bundle`).
 * No key: Photon and the FOSSGIS Valhalla server are free under fair use.
 */
import { createNavHandler } from "./nav.ts";
import { createRateLimiter } from "./rateLimit.ts";

// A search when the driver types, a route, a new one at most every 20 s off the road: 20 a minute is ample.
const rateLimit = createRateLimiter({ limit: 20, windowMs: 60_000, maxClients: 5_000 });

const handle = createNavHandler({
  fetch: (url, init) => fetch(url, init),
  nowMs: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  rateLimit,
  log: (line) => console.log(line),
});

export default {
  fetch(request: Request): Promise<Response> {
    return handle(request);
  },
};
