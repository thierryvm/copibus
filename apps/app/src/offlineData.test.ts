import { describe, expect, it } from "vitest";
import { keepDataOffline, type OfflineDataEnv } from "./offlineData.ts";
import indexFile from "../public/data/index.json";

function setup(controlled = false, failing: readonly string[] = []) {
  const kept = new Set<string>();
  const env: OfflineDataEnv = {
    controlled: () => controlled,
    ready: async () => undefined,
    cache: async () => ({
      match: async (url) => (kept.has(String(url)) ? new Response("") : undefined),
      add: async (url) => {
        if (failing.includes(String(url))) throw new TypeError("offline");
        kept.add(String(url));
      },
      put: async (url) => void kept.add(String(url)),
    }),
    fetch: async () => new Response(JSON.stringify(indexFile)),
  };
  return { env, kept };
}

describe("services kept from the very first visit", () => {
  it("keeps the services, the empty runs, the turns and every line", async () => {
    const { env, kept } = setup();
    await keepDataOffline(env);
    for (const f of ["index", "duties", "deadheads", "maneuvers", "speeds"]) expect(kept).toContain(`/data/${f}.json`);
    expect([...kept].filter((u) => u.startsWith("/data/lines/")).length).toBeGreaterThan(5);
  });
  it("keeps the rest when one file fails", async () => {
    const { env, kept } = setup(false, ["/data/maneuvers.json"]);
    await keepDataOffline(env);
    expect(kept).toContain("/data/duties.json");
    expect(kept).not.toContain("/data/maneuvers.json");
  });
  it("leaves it to the service worker once it serves the page", async () => {
    const { env, kept } = setup(true);
    await keepDataOffline(env);
    expect(kept.size).toBe(0);
  });
});
