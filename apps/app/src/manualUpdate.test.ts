import { describe, expect, it, vi } from "vitest";
import { DOWNLOAD_TIMEOUT_MS, runManualUpdate, type ManualUpdateEnv } from "./manualUpdate.ts";

function env(over: Partial<ManualUpdateEnv> = {}) {
  return {
    runningId: "old",
    latestId: async () => "new",
    download: vi.fn(async () => undefined),
    apply: vi.fn(async () => undefined),
    after: () => () => undefined,
    ...over,
  };
}

describe("runManualUpdate", () => {
  it("says the app is up to date without touching anything", async () => {
    const e = env({ latestId: async () => "old" });
    const found = vi.fn();
    expect(await runManualUpdate(e, found)).toBe("current");
    expect(found).not.toHaveBeenCalled();
    expect(e.download).not.toHaveBeenCalled();
    expect(e.apply).not.toHaveBeenCalled();
  });

  it("never claims to be up to date without a network", async () => {
    const e = env({ latestId: async () => null });
    expect(await runManualUpdate(e, vi.fn())).toBe("offline");
    expect(e.apply).not.toHaveBeenCalled();
  });

  it("downloads the new version before switching to it", async () => {
    const steps: string[] = [];
    const e = env({
      download: async () => void steps.push("download"),
      apply: async () => void steps.push("apply"),
    });
    expect(await runManualUpdate(e, (id) => steps.push(`found ${id}`))).toBe("applying");
    expect(steps).toEqual(["found new", "download", "apply"]);
  });

  it("still switches when the download fails: applying has its own fallback", async () => {
    const e = env({ download: () => Promise.reject(new Error("network")) });
    expect(await runManualUpdate(e, vi.fn())).toBe("applying");
    expect(e.apply).toHaveBeenCalledTimes(1);
  });

  it("answers on a slow network and keeps the running version", async () => {
    const after = vi.fn((_ms: number, listener: () => void) => {
      listener();
      return () => undefined;
    });
    const e = env({ download: () => new Promise(() => undefined), after });
    expect(await runManualUpdate(e, vi.fn())).toBe("slow");
    expect(after).toHaveBeenCalledWith(DOWNLOAD_TIMEOUT_MS, expect.any(Function));
    expect(e.apply).not.toHaveBeenCalled();
  });
});
