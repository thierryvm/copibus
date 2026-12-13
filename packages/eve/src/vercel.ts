/**
 * Vercel entry (bundled to api/_eve.mjs by `pnpm --filter @copibus/eve bundle`): Ève's MCP endpoint for a Claude custom connector.
 * The secret is the COPIBUS_MCP_TOKEN environment variable (never in git).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { handleMcp, parseEveData, type EveData } from "./index.ts";
import { createRateLimiter } from "./rateLimit.ts";

const DATA_DIR = join(process.cwd(), "apps", "app", "public", "data");

// Claude makes a handful of calls per question: 60 a minute per address is ample.
const rateLimit = createRateLimiter({ limit: 60, windowMs: 60_000, maxClients: 5_000 });

let cached: Promise<EveData> | null = null;

function loadData(): Promise<EveData> {
  cached ??= parseEveData(async (path) => JSON.parse(await readFile(join(DATA_DIR, path), "utf8"))).catch((e: unknown) => {
    cached = null;
    throw e;
  });
  return cached;
}

export default {
  fetch(request: Request): Promise<Response> {
    return handleMcp(request, {
      token: process.env.COPIBUS_MCP_TOKEN,
      loadData,
      fetch: (url, init) => fetch(url, init),
      now: () => new Date(),
      log: (line) => console.log(line),
      rateLimit,
    });
  },
};
