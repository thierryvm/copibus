import { clientAddress, createRateLimiter } from "./rateLimit.ts";
import { createCharBudget, createTtsHandler, OWNER_CODE_SHA256 } from "./tts.ts";

// Azure F0 allows about 500k characters a month: keep each client modest.
const rateLimit = createRateLimiter({ limit: 40, windowMs: 60_000, maxClients: 5_000 });

const handle = createTtsHandler({
  key: process.env.AZURE_SPEECH_KEY,
  region: process.env.AZURE_SPEECH_REGION,
  ownerCodeSha256: process.env.TTS_OWNER_CODE_SHA256 || OWNER_CODE_SHA256,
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
