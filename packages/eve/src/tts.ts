// Text-to-speech proxy: turns a short French sentence into an mp3 spoken by an
// Azure neural voice. The key stays on the server; the client only sends text.

export const TTS_VOICES = ["fr-BE-CharlineNeural", "fr-BE-GerardNeural"] as const;
export type TtsVoice = (typeof TTS_VOICES)[number];
export const DEFAULT_VOICE: TtsVoice = "fr-BE-CharlineNeural";
export const MAX_TEXT_LENGTH = 500;

// Only regions we deliberately use: the env value is never trusted to build a host.
const MAX_BODY = 4_096;
const REGIONS = new Set(["francecentral", "westeurope", "northeurope", "switzerlandnorth"]);

/** Header carrying the owner's voice code: the Azure quota is Thierry's alone. */
export const OWNER_HEADER = "x-copibus-voice-code";

export interface TtsDeps {
  key: string | undefined;
  /**
   * SHA-256 (hex) of the code that unlocks the Azure voices. The free quota
   * belongs to one driver: everyone else speaks with Piper on their own phone.
   * Only the hash is known here (the repository is public); the code itself
   * has about 124 random bits, so the hash cannot be reversed. Unset or
   * malformed means nobody may use it.
   */
  ownerCodeSha256: string | undefined;
  region: string | undefined;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  nowMs: () => number;
  rateLimit: (client: string, nowMs: number) => number;
  /** Books `chars` against a shared character budget; false once it is spent. */
  spendChars: (chars: number, nowMs: number) => boolean;
  clientOf: (request: Request) => string;
  log: (line: string) => void;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

export function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildSsml(text: string, voice: TtsVoice): string {
  return (
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="fr-BE">` +
    `<voice name="${voice}">${escapeXml(text)}</voice></speak>`
  );
}

// Strips control characters and collapses whitespace; returns null when unusable.
export function cleanText(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // eslint-disable-next-line no-control-regex -- removing control characters on purpose
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (text.length === 0 || text.length > MAX_TEXT_LENGTH) return null;
  return text;
}

/**
 * SHA-256 of the owner's voice code (25 random characters, given to Thierry in
 * the project thread on 2026-12-20; his phone keeps it in Moi). To change the
 * code, set TTS_OWNER_CODE_SHA256 on Vercel: it takes precedence.
 */
export const OWNER_CODE_SHA256 = "f014e0c6b1d9d4a442f10fdcfa5544f1cd56eaabc4a50e4fd017386b48d2d78f";

/** Hex SHA-256 of a UTF-8 string. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Equal strings, in a time that does not depend on where they differ. */
export function sameCode(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

function isVoice(value: unknown): value is TtsVoice {
  return typeof value === "string" && (TTS_VOICES as readonly string[]).includes(value);
}

/** Reads the body as UTF-8, refusing it once it grows past `max` bytes. */
async function readBounded(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(declared) || declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * A per-instance character budget over a rolling day. Azure F0 gives about
 * 500k characters a month, so the default keeps one instance under ~16k a day.
 */
export function createCharBudget(perDay = 16_000): (chars: number, nowMs: number) => boolean {
  let dayStart = 0;
  let used = 0;
  return (chars, nowMs) => {
    if (nowMs - dayStart >= 86_400_000) {
      dayStart = nowMs;
      used = 0;
    }
    if (used + chars > perDay) return false;
    used += chars;
    return true;
  };
}

export function createTtsHandler(deps: TtsDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "POST") return json(405, { error: "method" }, { allow: "POST" });

    // Count every POST, valid or not, so bad requests are not free.
    const wait = deps.rateLimit(deps.clientOf(request), deps.nowMs());
    if (wait > 0) return json(429, { error: "rate-limited" }, { "retry-after": String(wait) });

    // Only the app itself may call: a cross-site "simple" request skips CORS preflight.
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return json(403, { error: "forbidden" });
    // The owner's code, checked before anything is read or spent.
    const expected = deps.ownerCodeSha256?.trim().toLowerCase() ?? "";
    if (!/^[0-9a-f]{64}$/.test(expected)) return json(503, { error: "not-configured" });
    const given = (request.headers.get(OWNER_HEADER) ?? "").trim().slice(0, 200);
    if (given === "" || !sameCode(await sha256Hex(given), expected)) return json(403, { error: "owner-only" });

    const type = request.headers.get("content-type") ?? "";
    if (!type.toLowerCase().startsWith("application/json")) return json(415, { error: "content-type" });

    let body: unknown;
    try {
      const raw = await readBounded(request, MAX_BODY);
      if (raw === null) return json(413, { error: "too-big" });
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "bad-request" });
    }
    const fields = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    const text = cleanText(fields.text);
    if (text === null) return json(400, { error: "bad-text" });
    if (fields.voice !== undefined && !isVoice(fields.voice)) return json(400, { error: "bad-voice" });
    const voice: TtsVoice = isVoice(fields.voice) ? fields.voice : DEFAULT_VOICE;

    const region = deps.region?.trim().toLowerCase();
    if (!deps.key || !region || !REGIONS.has(region)) return json(503, { error: "not-configured" });

    if (!deps.spendChars(text.length, deps.nowMs())) return json(503, { error: "budget" });

    try {
      const upstream = await deps.fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: "POST",
        headers: {
          "Ocp-Apim-Subscription-Key": deps.key,
          "Content-Type": "application/ssml+xml; charset=utf-8",
          "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
          "User-Agent": "copibus",
        },
        body: buildSsml(text, voice),
        signal: AbortSignal.timeout(8_000),
      });
      if (!upstream.ok) {
        deps.log(`tts upstream status ${upstream.status}`);
        return json(502, { error: "upstream" });
      }
      const audio = await upstream.arrayBuffer();
      return new Response(audio, {
        status: 200,
        headers: {
          "content-type": "audio/mpeg",
          // Same text and voice always give the same audio: let the browser keep it.
          "cache-control": "private, max-age=86400",
        },
      });
    } catch (error) {
      deps.log(`tts upstream error ${error instanceof Error ? error.name : "unknown"}`);
      return json(502, { error: "upstream" });
    }
  };
}
