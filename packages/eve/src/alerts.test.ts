import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rateLimit.ts";
import { BMC_ALERT_URL, createAlertsHandler } from "./alerts.ts";

const feed = {
  header: { timestamp: 1797690385 },
  entity: [
    {
      id: "rs:tec:sprimont",
      alert: {
        informedEntity: [{ routeId: "gr:tec:L0065-24185", stopId: "gs:tec:LSphote1" }],
        effect: 9,
        cause: 10,
        headerText: { translation: [{ language: "fr", text: "Sprimont | Travaux | Lignes 65 - 727" }] },
      },
    },
    { id: "rs:tec:other", alert: { informedEntity: [{ routeId: "gr:tec:H4483-24074" }], effect: 7 } },
  ],
};

function setup(key: string | undefined = "k", status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: string[] = [];
  let now = 0;
  const handle = createAlertsHandler({
    key,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return new Response(JSON.stringify(feed), { status });
    },
    nowMs: () => now,
    rateLimit: createRateLimiter({ limit: 3, windowMs: 60_000, maxClients: 10 }),
    log: (l) => logs.push(l),
  });
  return { handle, calls, logs, tick: (ms: number) => (now += ms) };
}

const get = (q: string, ip = "1.1.1.1") => new Request(`https://x.test/api/alerts${q}`, { headers: { "x-forwarded-for": ip } });

describe("alerts endpoint", () => {
  it("returns only the notices of the asked lines, with the key and a CDN cache", async () => {
    const { handle, calls } = setup();
    const res = await handle(get("?routes=gr:tec:L0065-24185"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=180");
    const body = (await res.json()) as { alerts: { id: string }[] };
    expect(body.alerts.map((a) => a.id)).toEqual(["rs:tec:sprimont"]);
    expect(calls[0]?.url).toBe(BMC_ALERT_URL);
    expect((calls[0]?.init.headers as Record<string, string>)["bmc-partner-key"]).toBe("k");
  });

  it("works without a key, and shares one upstream call for five minutes", async () => {
    const { handle, calls, tick } = setup("");
    await handle(get("?routes=gr:tec:L0065-24185", "a"));
    await handle(get("?routes=gr:tec:L0064-24183", "b"));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init.headers).toEqual({});
    tick(5 * 60_000 + 1);
    await handle(get("?routes=gr:tec:L0065-24185", "c"));
    expect(calls).toHaveLength(2);
  });

  it("refuses bad queries, floods and upstream errors without leaking the key", async () => {
    const { handle } = setup();
    expect((await handle(get("?routes=65"))).status).toBe(400);
    expect((await handle(new Request("https://x.test/api/alerts?routes=gr:tec:L0065-24185", { method: "POST" }))).status).toBe(405);
    for (let i = 0; i < 3; i++) expect((await handle(get("?routes=gr:tec:L0065-24185", "z"))).status).toBe(200);
    expect((await handle(get("?routes=gr:tec:L0065-24185", "z"))).status).toBe(429);
    const bad = setup("secret", 500);
    expect((await bad.handle(get("?routes=gr:tec:L0065-24185"))).status).toBe(502);
    expect(bad.logs.join(" ")).not.toContain("secret");
    // A failed call is not cached: the next one tries again.
    await bad.handle(get("?routes=gr:tec:L0065-24185", "y"));
    expect(bad.logs).toHaveLength(2);
  });
});
