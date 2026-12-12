import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { brusselsNow } from "./clock.ts";
import { nextStep, dutySummary } from "./duty.ts";
import { handleMcp, parseEveData, type EveContext, type EveData } from "./index.ts";
import type { DutyVersion, IsoWeekday } from "@copibus/core";
import { weatherLabel, weatherSentence } from "./weather.ts";

const DATA_DIR = join(import.meta.dirname, "..", "..", "..", "apps", "app", "public", "data");
const loaded = await parseEveData(async (p) => JSON.parse(await readFile(join(DATA_DIR, p), "utf8")));

// The public file holds no personal planning: the tests plan their own week
// (synthetic week, not a real assignment: Mon 23/11 → 207, Tue 24/11 → 203,
// Wed 25/11 → 201) from the generic versions.
function planned(genericId: string, ymd: string, day: IsoWeekday): DutyVersion {
  const generic = loaded.versions.find((v) => v.id === genericId);
  if (!generic) throw new Error(`missing generic version ${genericId}`);
  return { ...generic, id: `${generic.service}-${ymd}`, date: ymd, days: [day] };
}
const data: EveData = {
  ...loaded,
  versions: [
    planned("207-NSA", "20261123", 1),
    planned("203-NSA", "20261124", 2),
    planned("201-NS3", "20261125", 3),
    ...loaded.versions,
  ],
};
const TOKEN = "t".repeat(40);

function ctx(now = new Date("2026-11-24T07:00:00Z")): EveContext {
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
});

describe("duty answers", () => {
  it("uses Brussels time", () => {
    expect(brusselsNow(new Date("2026-11-23T23:30:00Z"))).toEqual({ ymd: "20261124", seconds: 30 * 60 });
  });
  it("gives the next step of the planned duty (Tuesday 24/11, 08:00 local)", () => {
    const text = nextStep(data, { ymd: "20261124", seconds: 8 * 3600 }, undefined);
    expect(text).toMatch(/^Service 203\. En cours : /);
    expect(text).toContain("Ensuite dans");
    expect(text.split("\n")).toHaveLength(2);
  });
  it("announces the start before the duty begins", () => {
    expect(nextStep(data, { ymd: "20261124", seconds: 4 * 3600 }, undefined)).toMatch(/^Service 203 : prise dans 1 h 48\. 05:48/);
  });
  it("points to the next duty when today's is over", () => {
    expect(nextStep(data, { ymd: "20261124", seconds: 20 * 3600 }, undefined)).toMatch(/^Plus rien aujourd'hui\. Prochain : service 201 mercredi 25\/11/);
  });
  it("asks for the service number when none is planned", () => {
    expect(dutySummary(data, "20261127", undefined)).toMatch(/^Aucun service planifié/);
  });
  it("summarises a weekday version picked from the TEC day code", () => {
    const text = dutySummary(data, "20261127", "207");
    expect(text).toMatch(/^Service 207, vendredi 27\/11, /);
    expect(text).toContain("en ligne 362-103");
  });
  it("links courses to the TEC trip (headsign and arrival)", () => {
    expect(dutySummary(data, "20261124", undefined)).toMatch(/en ligne 65-10 depuis .+ → .+ \(arr\. \d\d:\d\d\)/);
  });
  it("flags a bus change", () => {
    expect(dutySummary(data, "20261124", undefined)).toContain("CHANGEMENT de bus : 505049");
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
      hourly: { time: ["2026-11-24T09:00"], temperature_2m: [0], weather_code: [61], precipitation_probability: [80] },
    });
    expect(s).toBe("Banneux : 0 °C, pluie, vent 12 km/h. Pluie probable vers 9 h. ATTENTION : risque de verglas.");
  });
});
