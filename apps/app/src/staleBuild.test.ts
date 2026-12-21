import { describe, expect, it, vi } from "vitest";
import { reconcileBuild, type StaleBuildEnv } from "./staleBuild.ts";

function env(over: Partial<StaleBuildEnv> = {}): StaleBuildEnv {
  let tried: string | null = null;
  return {
    latestId: async () => "new",
    isDriving: () => false,
    runningId: "old",
    applyWaiting: () => false,
    hardReload: vi.fn(async () => undefined),
    triedFor: () => tried,
    markTried: (id) => {
      tried = id;
    },
    ...over,
  };
}

describe("reconcileBuild", () => {
  it("does nothing when the running build is the latest", async () => {
    expect(await reconcileBuild(env({ latestId: async () => "old" }))).toBe("current");
  });
  it("does nothing when the latest build cannot be read (offline)", async () => {
    expect(await reconcileBuild(env({ latestId: async () => null }))).toBe("unknown");
  });
  it("never reloads under a driving screen", async () => {
    const e = env({ isDriving: () => true });
    expect(await reconcileBuild(e)).toBe("driving");
    expect(e.hardReload).not.toHaveBeenCalled();
  });
  it("takes the waiting version when there is one", async () => {
    const e = env({ applyWaiting: () => true });
    expect(await reconcileBuild(e)).toBe("applied");
    expect(e.hardReload).not.toHaveBeenCalled();
  });
  it("resets the service worker once, then gives up on the same build", async () => {
    const e = env();
    expect(await reconcileBuild(e)).toBe("reloaded");
    expect(await reconcileBuild(e)).toBe("gave-up");
    expect(e.hardReload).toHaveBeenCalledTimes(1);
  });
});
