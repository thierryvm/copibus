import { describe, expect, it } from "vitest";
import { createRateLimiter } from "./rateLimit.ts";
import { BMC_VM_URL, createRealtimeHandler } from "./realtime.ts";

const feed = {
  ServiceDelivery: {
    ResponseTimestamp: "2026-12-13T16:00:00+01:00",
    VehicleMonitoringDelivery: [
      {
        VehicleActivity: [
          { RecordedAtTime: "2026-12-13T15:59:40+01:00", MonitoredVehicleJourney: { LineRef: "BE:BMC:Line:gr_tec_L0727_1:", VehicleLocation: { Latitude: 50.4, Longitude: 5.6 } } },
          { RecordedAtTime: "2026-12-13T15:59:40+01:00", MonitoredVehicleJourney: { LineRef: "BE:BMC:Line:gr_tec_L0064_1:", VehicleLocation: { Latitude: 50.4, Longitude: 5.6 } } },
        ],
      },
    ],
  },
};

function setup(key = "k", status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: string[] = [];
  let now = 0;
  const handle = createRealtimeHandler({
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

const get = (q: string, ip = "1.1.1.1") => new Request(`https://x.test/api/realtime${q}`, { headers: { "x-forwarded-for": ip } });

describe("realtime endpoint", () => {
  it("returns only the asked lines, with the key in the header and a CDN cache", async () => {
    const { handle, calls } = setup();
    const res = await handle(get("?lines=727"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("s-maxage=20");
    const body = (await res.json()) as { vehicles: { line: string }[] };
    expect(body.vehicles.map((v) => v.line)).toEqual(["727"]);
    expect(calls[0]?.url).toBe(BMC_VM_URL);
    expect((calls[0]?.init.headers as Record<string, string>)["bmc-partner-key"]).toBe("k");
  });

  it("shares one upstream call within the cache time", async () => {
    const { handle, calls, tick } = setup();
    await handle(get("?lines=727", "a"));
    await handle(get("?lines=64", "b"));
    expect(calls).toHaveLength(1);
    tick(21_000);
    await handle(get("?lines=727", "c"));
    expect(calls).toHaveLength(2);
  });

  it("refuses bad queries, a missing key, floods and upstream errors without leaking the key", async () => {
    expect((await setup().handle(get("?lines=abc;"))).status).toBe(400);
    expect((await setup("").handle(get("?lines=727"))).status).toBe(503);
    const s = setup();
    for (let i = 0; i < 3; i++) await s.handle(get("?lines=727"));
    expect((await s.handle(get("?lines=727"))).status).toBe(429);
    const bad = setup("secret-key", 500);
    expect((await bad.handle(get("?lines=727"))).status).toBe(502);
    expect(bad.logs.join(" ")).not.toContain("secret-key");
    expect((await bad.handle(new Request("https://x.test/api/realtime?lines=727", { method: "POST" }))).status).toBe(405);
  });
});
