import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brusselsNow } from "./clock.ts";
import { nextStep, dutySummary } from "./duty.ts";
import { handleMcp, parseEveData, type EveContext, type EveData } from "./index.ts";
import type { DutyVersion, IsoWeekday } from "@copibus/core";
import { weatherLabel, weatherSentence } from "./weather.ts";
import { clientAddress, createRateLimiter } from "./rateLimit.ts";

const DATA_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "app", "public", "data");
const loaded = await parseEveData(async (p) => JSON.parse(await readFile(join(DATA_DIR, p), "utf8")));

// The public file holds no personal planning: the tests plan their own week
// (synthetic week, not a real assignment: Mon 14/12 → 207, Tue 15/12 → 203,
// Wed 16/12 → 201) from the generic versions.
function planned(genericId: string, ymd: string, day: IsoWeekday): DutyVersion {
  const generic = loaded.versions.find((v) => v.id === genericId);
  if (!generic) throw new Error(`missing generic version ${genericId}`);
  return { ...generic, id: `${generic.service}-${ymd}`, date: ymd, days: [day] };
}
const data: EveData = {
  ...loaded,
  versions: [
    planned("207-NSA", "20261214", 1),
    planned("203-NSA", "20261215", 2),
    planned("201-NS3", "20261216", 3),
    ...loaded.versions,
  ],
};
const TOKEN = "t".repeat(40);

function ctx(now = new Date("2026-12-15T07:00:00Z")): EveContext {
  return {
    token: TOKEN,
    loadData: async () => data,
    fetch: () => Promise.reject(new Error("no network in tests")),
    now: () => now,
  };
}

function post(body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }): Request {
  return new Request("https://copibus.example/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

describe("auth", () => {
  it("refuses requests without the token", async () => {
    expect((await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, {}), ctx())).status).toBe(401);
  });
  it("refuses a wrong token", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, { "x-api-key": "x".repeat(40) }), ctx());
    expect(res.status).toBe(401);
  });
  it("accepts x-api-key", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, { "x-api-key": TOKEN }), ctx());
    expect(res.status).toBe(200);
  });
  it("ignores a BOM and a trailing CR in the configured token", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }), { ...ctx(), token: `\uFEFF${TOKEN}\r` });
    expect(res.status).toBe(200);
  });
  it("fails closed when no token is configured", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }), { ...ctx(), token: undefined });
    expect(res.status).toBe(503);
  });
  it("rejects a short configured token", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }), { ...ctx(), token: "short" });
    expect(res.status).toBe(503);
  });
});

describe("protocol", () => {
  it("negotiates the client's version when supported", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }), ctx());
    const json = (await res.json()) as { result: { protocolVersion: string; capabilities: object } };
    expect(json.result.protocolVersion).toBe("2025-06-18");
    expect(json.result.capabilities).toHaveProperty("tools");
  });
  it("answers notifications with 202", async () => {
    expect((await handleMcp(post({ jsonrpc: "2.0", method: "notifications/initialized" }), ctx())).status).toBe(202);
  });
  it("lists three tools", async () => {
    const json = (await (await handleMcp(post({ jsonrpc: "2.0", id: 2, method: "tools/list" }), ctx())).json()) as {
      result: { tools: { name: string }[] };
    };
    expect(json.result.tools.map((t) => t.name)).toEqual(["prochaine_etape", "service_du_jour", "meteo"]);
  });
  it("refuses GET", async () => {
    const res = await handleMcp(new Request("https://x/api/mcp", { headers: { authorization: `Bearer ${TOKEN}` } }), ctx());
    expect(res.status).toBe(405);
  });
  it("reports bad JSON", async () => {
    const req = new Request("https://x/api/mcp", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: "{" });
    expect((await handleMcp(req, ctx())).status).toBe(400);
  });
  it("calls a tool", async () => {
    const res = await handleMcp(
      post({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "prochaine_etape", arguments: {} } }),
      ctx(),
    );
    const json = (await res.json()) as { result: { content: { text: string }[]; isError: boolean } };
    expect(json.result.isError).toBe(false);
    expect(json.result.content[0]?.text).toContain("Service 203");
  });
  it("turns a network failure into a short tool error", async () => {
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "meteo", arguments: {} } }), ctx());
    const json = (await res.json()) as { result: { content: { text: string }[]; isError: boolean } };
    expect(json.result.isError).toBe(true);
  });
  it("refuses a declared oversized body without reading it", async () => {
    const req = new Request("https://x/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}`, "content-length": String(65 * 1024) },
      body: "{}",
    });
    expect((await handleMcp(req, ctx())).status).toBe(413);
  });
  it("counts bytes, not characters, against the body limit", async () => {
    // 40 000 two-byte characters: under 64 Ki characters, over 64 KiB.
    const big = JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping", params: { pad: "é".repeat(40_000) } });
    const req = new Request("https://x/api/mcp", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: big });
    expect((await handleMcp(req, ctx())).status).toBe(413);
  });
  it("still reads a small multibyte body", async () => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping", params: { note: "Liège Guillemins" } });
    const req = new Request("https://x/api/mcp", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body });
    expect((await handleMcp(req, ctx())).status).toBe(200);
  });
  it("refuses an oversized body sent without its length", async () => {
    const big = JSON.stringify({ jsonrpc: "2.0", id: 9, method: "ping", params: { pad: "x".repeat(70 * 1024) } });
    const req = new Request("https://x/api/mcp", { method: "POST", headers: { authorization: `Bearer ${TOKEN}` }, body: big });
    expect((await handleMcp(req, ctx())).status).toBe(413);
  });
});

describe("rate limit", () => {
  it("lets a client through up to the limit, then asks it to wait", () => {
    const limit = createRateLimiter({ limit: 2, windowMs: 60_000, maxClients: 10 });
    expect(limit("a", 0)).toBe(0);
    expect(limit("a", 1_000)).toBe(0);
    expect(limit("a", 2_000)).toBe(58);
    expect(limit("b", 2_000)).toBe(0);
    expect(limit("a", 60_000)).toBe(0);
  });
  it("never evicts a running window, so flooding cannot reset a throttled client", () => {
    const limit = createRateLimiter({ limit: 1, windowMs: 60_000, maxClients: 2 });
    limit("a", 0);
    expect(limit("a", 0)).toBe(60);
    limit("b", 1_000);
    // Full of running windows: the newcomer waits instead of pushing "a" out.
    expect(limit("c", 2_000)).toBe(58);
    expect(limit("a", 2_000)).toBe(58);
  });
  it("makes room by dropping expired windows first", () => {
    const limit = createRateLimiter({ limit: 1, windowMs: 60_000, maxClients: 2 });
    limit("a", 0);
    limit("b", 30_000);
    limit("b", 30_000);
    // "a" expired at 60 s: "c" takes its place, "b" stays throttled.
    expect(limit("c", 61_000)).toBe(0);
    expect(limit("b", 61_000)).toBe(29);
  });
  it("answers 429 after too many wrong tokens", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxClients: 10 });
    const c = { ...ctx(new Date(0)), rateLimit: limiter };
    const headers = { "x-forwarded-for": "203.0.113.7, 10.0.0.1" };
    expect((await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, headers), c)).status).toBe(401);
    const res = await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, headers), c);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
  });
  it("still serves the right token from an address others have exhausted", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxClients: 10 });
    const c = { ...ctx(new Date(0)), rateLimit: limiter };
    const shared = { "x-forwarded-for": "203.0.113.7" };
    await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, shared), c);
    expect((await handleMcp(post({ jsonrpc: "2.0", id: 1, method: "ping" }, shared), c)).status).toBe(429);
    const ok = await handleMcp(post({ jsonrpc: "2.0", id: 2, method: "ping" }, { ...shared, authorization: `Bearer ${TOKEN}` }), c);
    expect(ok.status).toBe(200);
  });
  it("reads the first forwarded address", () => {
    expect(clientAddress(new Headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientAddress(new Headers({ "x-vercel-forwarded-for": "198.51.100.2" }))).toBe("198.51.100.2");
    expect(clientAddress(new Headers())).toBe("unknown");
  });
});

describe("duty answers", () => {
  it("uses Brussels time", () => {
    expect(brusselsNow(new Date("2026-12-14T23:30:00Z"))).toEqual({ ymd: "20261215", seconds: 30 * 60 });
  });
  it("gives the next step of the planned duty (Tuesday 15/12, 08:00 local)", () => {
    const text = nextStep(data, { ymd: "20261215", seconds: 8 * 3600 }, undefined);
    expect(text).toMatch(/^Service 203\. En cours : /);
    expect(text).toContain("Ensuite dans");
    expect(text.split("\n")).toHaveLength(2);
  });
  it("announces the start before the duty begins", () => {
    expect(nextStep(data, { ymd: "20261215", seconds: 4 * 3600 }, undefined)).toMatch(/^Service 203 : prise dans 1 h 48\. 05:48/);
  });
  it("points to the next duty when today's is over", () => {
    expect(nextStep(data, { ymd: "20261215", seconds: 20 * 3600 }, undefined)).toMatch(/^Plus rien aujourd'hui\. Prochain : service 201 mercredi 16\/12/);
  });
  it("asks for the service number when none is planned", () => {
    expect(dutySummary(data, "20261218", undefined)).toMatch(/^Aucun service planifié/);
  });
  it("summarises a weekday version picked from the TEC day code", () => {
    const text = dutySummary(data, "20261218", "207");
    expect(text).toMatch(/^Service 207, vendredi 18\/12, /);
    expect(text).toContain("en ligne 362-103");
  });
  it("links courses to the TEC trip (headsign and arrival)", () => {
    expect(dutySummary(data, "20261215", undefined)).toMatch(/en ligne 65-10 depuis .+ → .+ \(arr\. \d\d:\d\d\)/);
  });
  it("flags a bus change", () => {
    expect(dutySummary(data, "20261215", undefined)).toContain("CHANGEMENT de bus : 505049");
  });
});

describe("weather", () => {
  it("labels WMO codes", () => {
    expect(weatherLabel(0)).toBe("ciel dégagé");
    expect(weatherLabel(63)).toBe("pluie");
    expect(weatherLabel(95)).toBe("orage");
  });
  it("warns about ice", () => {
    const s = weatherSentence("Banneux", {
      current: { temperature_2m: 0.4, weather_code: 61, wind_speed_10m: 12, precipitation: 0.3 },
      hourly: { time: ["2026-12-15T09:00"], temperature_2m: [0], weather_code: [61], precipitation_probability: [80] },
    });
    expect(s).toBe("Banneux : 0 °C, pluie, vent 12 km/h. Pluie probable vers 9 h. ATTENTION : risque de verglas.");
  });
});
