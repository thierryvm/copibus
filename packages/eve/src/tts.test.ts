import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rateLimit.ts";
import { buildSsml, cleanText, createCharBudget, createTtsHandler, MAX_TEXT_LENGTH, OWNER_CODE_SHA256, OWNER_HEADER, sameCode, sha256Hex } from "./tts.ts";

const CODE = "owner-code-123456";
// sha256("owner-code-123456")
const CODE_SHA = createHash("sha256").update(CODE).digest("hex");

function setup(opts: { key?: string | undefined; ownerCodeSha256?: string | undefined; region?: string; status?: number; limit?: number; budget?: number } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: string[] = [];
  const handler = createTtsHandler({
    key: "key" in opts ? opts.key : "secret-key",
    ownerCodeSha256: "ownerCodeSha256" in opts ? opts.ownerCodeSha256 : CODE_SHA,
    region: "region" in opts ? opts.region : "francecentral",
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response(new Uint8Array([1, 2, 3]), { status: opts.status ?? 200 });
    },
    nowMs: () => 0,
    rateLimit: createRateLimiter({ limit: opts.limit ?? 10, windowMs: 60_000, maxClients: 10 }),
    spendChars: createCharBudget(opts.budget ?? 100_000),
    clientOf: () => "1.2.3.4",
    log: (line) => logs.push(line),
  });
  return { handler, calls, logs };
}

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("https://x/api/tts", {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", [OWNER_HEADER]: CODE, ...headers },
    body: JSON.stringify(body),
  });
}

describe("owner code", () => {
  it("compares codes exactly", () => {
    expect(sameCode(CODE, CODE)).toBe(true);
    expect(sameCode(`${CODE}x`, CODE)).toBe(false);
    expect(sameCode("", CODE)).toBe(false);
    expect(sameCode("owner-code-123457", CODE)).toBe(false);
  });

  it("keeps Azure for the owner: no code or a wrong one never reaches Azure", async () => {
    const { handler, calls } = setup();
    expect((await handler(post({ text: "Salut" }, { [OWNER_HEADER]: "" }))).status).toBe(403);
    expect((await handler(post({ text: "Salut" }, { [OWNER_HEADER]: "wrong-code-000000" }))).status).toBe(403);
    expect(calls).toHaveLength(0);
    expect((await handler(post({ text: "Salut" }))).status).toBe(200);
  });

  it("hashes like node and ships a well-formed owner hash", async () => {
    expect(await sha256Hex(CODE)).toBe(CODE_SHA);
    expect(OWNER_CODE_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("is closed to everyone while no hash (or a malformed one) is configured", async () => {
    for (const ownerCodeSha256 of [undefined, "", "short", CODE]) {
      const { handler, calls } = setup({ ownerCodeSha256 });
      expect((await handler(post({ text: "Salut" }))).status).toBe(503);
      expect(calls).toHaveLength(0);
    }
  });
});

describe("tts handler", () => {
  it("returns Charline's mp3 by default", async () => {
    const { handler, calls } = setup();
    const res = await handler(post({ text: "Bonjour Thierry" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(calls[0]?.url).toBe("https://francecentral.tts.speech.microsoft.com/cognitiveservices/v1");
    expect(String(calls[0]?.init.body)).toContain('<voice name="fr-BE-CharlineNeural">Bonjour Thierry</voice>');
  });

  it("accepts Gerard and rejects unknown voices", async () => {
    const { handler, calls } = setup();
    expect((await handler(post({ text: "Salut", voice: "fr-BE-GerardNeural" }))).status).toBe(200);
    expect(String(calls[0]?.init.body)).toContain("fr-BE-GerardNeural");
    expect((await handler(post({ text: "Salut", voice: "en-US-JennyNeural" }))).status).toBe(400);
    expect(calls).toHaveLength(1);
  });

  it("escapes SSML so text cannot inject markup", async () => {
    const { handler, calls } = setup();
    await handler(post({ text: '</voice><voice name="x">a & b' }));
    const body = String(calls[0]?.init.body);
    expect(body).toContain("&lt;/voice&gt;&lt;voice name=&quot;x&quot;&gt;a &amp; b");
    expect(body.match(/<voice /g)).toHaveLength(1);
  });

  it("rejects empty, too long, non-string text, bad JSON and GET", async () => {
    const { handler, calls } = setup();
    expect((await handler(post({ text: "   " }))).status).toBe(400);
    expect((await handler(post({ text: "a".repeat(MAX_TEXT_LENGTH + 1) }))).status).toBe(400);
    expect((await handler(post({ text: 42 }))).status).toBe(400);
    expect((await handler(new Request("https://x/api/tts", { method: "POST", headers: { "content-type": "application/json", [OWNER_HEADER]: CODE }, body: "{" }))).status).toBe(400);
    expect((await handler(new Request("https://x/api/tts"))).status).toBe(405);
    expect(calls).toHaveLength(0);
  });

  it("answers 503 without key or with a region outside the allowlist", async () => {
    expect((await setup({ key: undefined }).handler(post({ text: "a" }))).status).toBe(503);
    const evil = setup({ region: "evil.example.com/x?" });
    expect((await evil.handler(post({ text: "a" }))).status).toBe(503);
    expect(evil.calls).toHaveLength(0);
  });

  it("rate-limits per client", async () => {
    const { handler } = setup({ limit: 1 });
    expect((await handler(post({ text: "a" }))).status).toBe(200);
    const res = await handler(post({ text: "a" }));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).not.toBeNull();
  });

  it("refuses cross-site calls and non-JSON bodies before reading them", async () => {
    const { handler, calls } = setup();
    expect((await handler(post({ text: "a" }, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await handler(post({ text: "a" }, { "content-type": "text/plain" }))).status).toBe(415);
    expect(calls).toHaveLength(0);
  });

  it("refuses an oversized body with 413", async () => {
    const { handler, calls } = setup();
    expect((await handler(post({ text: "a", pad: "x".repeat(5_000) }))).status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it("counts bad requests against the rate limit", async () => {
    const { handler } = setup({ limit: 1 });
    expect((await handler(post({ text: 42 }))).status).toBe(400);
    expect((await handler(post({ text: "a" }))).status).toBe(429);
  });

  it("answers 503 once the character budget is spent, without calling Azure", async () => {
    const { handler, calls } = setup({ budget: 10 });
    expect((await handler(post({ text: "a".repeat(8) }))).status).toBe(200);
    expect((await handler(post({ text: "a".repeat(8) }))).status).toBe(503);
    expect(calls).toHaveLength(1);
  });

  it("maps upstream failure to 502 without logging text or key", async () => {
    const { handler, logs } = setup({ status: 401 });
    expect((await handler(post({ text: "Texte privé" }))).status).toBe(502);
    expect(logs.join(" ")).not.toMatch(/Texte|secret-key/);
  });
});

describe("char budget", () => {
  it("resets after a day", () => {
    const spend = createCharBudget(10);
    expect(spend(10, 0)).toBe(true);
    expect(spend(1, 1_000)).toBe(false);
    expect(spend(1, 86_400_000)).toBe(true);
  });
});

describe("helpers", () => {
  it("cleanText strips control characters and collapses spaces", () => {
    expect(cleanText("a\u0000 \n  b")).toBe("a b");
    expect(cleanText(undefined)).toBeNull();
  });

  it("buildSsml declares Belgian French", () => {
    expect(buildSsml("x", "fr-BE-CharlineNeural")).toContain('xml:lang="fr-BE"');
  });
});
