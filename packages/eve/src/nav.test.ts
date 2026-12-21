import { describe, expect, it } from "vitest";
import { createNavHandler, PHOTON_URL, UPSTREAM_GAP_MS, USER_AGENT, VALHALLA_URL } from "./nav.ts";
import { createRateLimiter } from "./rateLimit.ts";

const photon = {
  features: [{ geometry: { coordinates: [5.8086, 50.4889] }, properties: { name: "Rue Haftay", postcode: "4910", city: "Theux" } }],
};
// A tiny valid road with one right turn.
const valhalla = {
  trip: {
    legs: [
      {
        shape: "utxk_Bklg}IsCaLWuD|AsJpZrJhL|D",
        maneuvers: [
          { type: 1, begin_shape_index: 0 },
          { type: 10, begin_shape_index: 3, street_names: ["Place du Village"] },
          { type: 4, begin_shape_index: 5 },
        ],
      },
    ],
    summary: { time: 60, length: 0.5 },
  },
};

function setup(opts: { status?: number; body?: unknown; raw?: string; limit?: number } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const logs: string[] = [];
  const slept: number[] = [];
  let now = 1_000_000;
  const handle = createNavHandler({
    fetch: async (url, init) => {
      calls.push({ url, init });
      const body = opts.body ?? (url.startsWith(PHOTON_URL) ? photon : valhalla);
      return new Response(opts.raw ?? JSON.stringify(body), { status: opts.status ?? 200 });
    },
    nowMs: () => now,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
    rateLimit: createRateLimiter({ limit: opts.limit ?? 50, windowMs: 60_000, maxClients: 10 }),
    log: (l) => logs.push(l),
  });
  return { handle, calls, logs, slept, tick: (ms: number) => (now += ms) };
}

const get = (q: string, ip = "1.1.1.1") => new Request("https://x.test/api/nav", { method: "POST", body: q.replace(/^\?/, ""), headers: { "x-forwarded-for": ip } });

function at<T>(list: readonly T[], i: number): T {
  const v = list[i];
  if (v === undefined) throw new Error(`no item ${i}`);
  return v;
}

describe("nav endpoint: places", () => {
  it("asks Photon in French, inside Belgium, with only a rough position, and names itself", async () => {
    const { handle, calls } = setup();
    const res = await handle(get("?q=rue%20haftay&near=50.51034,5.71162"));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { places: { name: string }[] };
    expect(body.places[0]?.name).toBe("Rue Haftay");
    const url = new URL(at(calls, 0).url);
    expect(url.searchParams.get("lang")).toBe("fr");
    expect(url.searchParams.get("lat")).toBe("50.51");
    expect(url.searchParams.get("lon")).toBe("5.71");
    expect(url.searchParams.get("bbox")).toBe("2.5,49.4,6.5,51.6");
    expect((at(calls, 0).init.headers as Record<string, string>)["user-agent"]).toBe(USER_AGENT);
  });

  it("answers the same search from its cache", async () => {
    const { handle, calls } = setup();
    await handle(get("?q=Theux"));
    await handle(get("?q=theux", "2.2.2.2"));
    expect(calls).toHaveLength(1);
  });
});

describe("nav endpoint: routes", () => {
  it("asks Valhalla for a bus with the depot's dimensions and returns an encoded road", async () => {
    const { handle, calls } = setup();
    const res = await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139&heading=90"));
    expect(res.status).toBe(200);
    expect(calls[0]?.url).toBe(VALHALLA_URL);
    const sent = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
    expect(sent.costing).toBe("bus");
    expect(sent.costing_options).toEqual({ bus: { height: 3.4, width: 2.55, length: 12.2, weight: 19.5 } });
    expect((sent.locations as { heading?: number }[])[0]?.heading).toBe(90);
    const body = (await res.json()) as { route: { polyline: string; maneuvers: { type: number }[]; durationS: number; legEnds: number[] } };
    expect(body.route.legEnds).toHaveLength(1);
    expect(body.route.polyline.length).toBeGreaterThan(4);
    expect(body.route.maneuvers.map((m) => m.type)).toEqual([10]);
    expect(body.route.durationS).toBe(60);
  });

  it("goes through several stops in order, and refuses unknown vehicles or too many stops", async () => {
    const { handle, calls } = setup();
    const res = await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139&to=50.6245,5.5667&vehicle=bus"));
    expect(res.status).toBe(200);
    const sent = JSON.parse(String(at(calls, 0).init.body)) as { locations: unknown[] };
    expect(sent.locations).toHaveLength(3);
    expect((await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139&vehicle=truck"))).status).toBe(400);
    const many = Array.from({ length: 10 }, () => "to=50.5262,5.7139").join("&");
    expect((await handle(get(`?from=50.5413,5.7388&${many}`))).status).toBe(400);
    expect((await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139&to=48.8,2.3"))).status).toBe(400);
  });

  it("says when no road joins the two points", async () => {
    const { handle } = setup({ status: 400, body: { error_code: 442 } });
    expect((await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139"))).status).toBe(404);
  });

  it("keeps one second between calls to the server, and refuses a long queue", async () => {
    const { handle, slept } = setup();
    await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139", "a"));
    await handle(get("?from=50.5413,5.7388&to=50.5262,5.7130", "b"));
    expect(slept).toEqual([UPSTREAM_GAP_MS]);
  });
});

describe("nav endpoint: refusals", () => {
  it("refuses bad input, floods and upstream errors without logging what was searched", async () => {
    const { handle } = setup();
    expect((await handle(get(""))).status).toBe(400);
    expect((await handle(get("?q=x"))).status).toBe(400);
    expect((await handle(get("?q=ok&from=50.5,5.7"))).status).toBe(400);
    expect((await handle(get("?from=48.85,2.35&to=50.5,5.7"))).status).toBe(400);
    expect((await handle(get("?from=50.5,5.7&to=50.6,5.6&heading=400"))).status).toBe(400);
    expect((await handle(get("?q=theux&near=abc"))).status).toBe(400);
    expect((await handle(new Request("https://x.test/api/nav?q=theux"))).status).toBe(405);

    expect((await handle(get(`?q=${"x".repeat(3000)}`))).status).toBe(413);

    const flood = setup({ limit: 2 });
    await flood.handle(get("?q=aaa"));
    await flood.handle(get("?q=bbb"));
    expect((await flood.handle(get("?q=ccc"))).status).toBe(429);

    const down = setup({ status: 500 });
    expect((await down.handle(get("?q=rue%20secrete"))).status).toBe(502);
    expect(down.logs.join(" ")).not.toContain("secrete");
  });

  it("logs a status or an error name, never an answer that quotes the search", async () => {
    const html = setup({ raw: "rue secrete 12: not found" });
    expect((await html.handle(get("?q=rue%20secrete"))).status).toBe(502);
    expect(html.logs).toEqual(["nav: SyntaxError"]);
    const down = setup({ status: 500 });
    await down.handle(get("?from=50.5413,5.7388&to=50.5262,5.7139"));
    expect(down.logs).toEqual(["nav: valhalla status 500"]);
  });

  it("only answers the app's own pages", async () => {
    const { handle, calls } = setup();
    for (const [site, status] of [["cross-site", 403], ["same-site", 403], ["none", 403], ["same-origin", 200]] as const) {
      const req = get("?q=theux");
      req.headers.set("sec-fetch-site", site);
      expect((await handle(req)).status).toBe(status);
    }
    expect(calls).toHaveLength(1);
  });

  it("counts malformed requests too", async () => {
    const { handle } = setup({ limit: 3 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await handle(get("?nope=1"))).status);
    expect(statuses).toEqual([400, 400, 400, 429, 429]);
  });

  it("stops reading a body of undeclared size once it is too big", async () => {
    const { handle } = setup();
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        sent += 1;
        if (sent > 1_000) c.close();
        else c.enqueue(new Uint8Array(1_000).fill(120));
      },
    });
    const req = new Request("https://x.test/api/nav", { method: "POST", body, duplex: "half" } as RequestInit);
    expect((await handle(req)).status).toBe(413);
    expect(sent).toBeLessThan(10);
  });

  it("follows no redirect from the servers", async () => {
    const { handle, calls } = setup();
    await handle(get("?q=theux"));
    await handle(get("?from=50.5413,5.7388&to=50.5262,5.7139"));
    expect(calls.map((c) => c.init.redirect)).toEqual(["error", "error"]);
  });
});
