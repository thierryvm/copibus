import { clientAddress, createRateLimiter } from "./rateLimit.ts";
import { createCharBudget, createTtsHandler } from "./tts.ts";

// Azure F0 allows about 500k characters a month: keep each client modest.
const rateLimit = createRateLimiter({ limit: 40, windowMs: 60_000, maxClients: 5_000 });

const handle = createTtsHandler({
  key: process.env.AZURE_SPEECH_KEY,
  region: process.env.AZURE_SPEECH_REGION,
  ownerCode: process.env.TTS_OWNER_CODE,
  fetch: (url, init) => fetch(url, init),
  nowMs: () => Date.now(),
  rateLimit,
  spendChars: createCharBudget(),
  clientOf: (request) => clientAddress(request.headers),
  log: (line) => console.log(line),
});

export default {
  fetch(request: Request): Promise<Response> {
    return handle(request);
  },
};
