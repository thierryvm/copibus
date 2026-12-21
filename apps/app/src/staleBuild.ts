/** What the stale-build check needs from the browser, so tests can stand in for it. */
export interface StaleBuildEnv {
  /** The id of the latest deployed build (from /build.json), or null when it cannot be read. */
  readonly latestId: () => Promise<string | null>;
  /** A driving screen is open, or something is being typed, scanned or read once: never reload under the driver. */
  readonly isBusy: () => boolean;
  /** The build id of the code that is running. */
  readonly runningId: string;
  /** Ask the service worker to take the waiting version (reloads the page); false when none waits. */
  readonly applyWaiting: () => boolean;
  /** Last resort: drop the service workers and their caches, then reload. Local data is not touched. */
  readonly hardReload: () => Promise<void>;
  /** The target id a hard reload was already tried for (kept across the reload), to never loop. */
  readonly triedFor: () => string | null;
  readonly markTried: (id: string) => void;
}

export type StaleOutcome = "current" | "unknown" | "busy" | "applied" | "reloaded" | "gave-up";

/**
 * A home-screen app on iPhone can stay on an old build: its service worker did
 * not install the new one, or the banner never showed. The check compares the
 * running build with the deployed one and, when they differ and the driver is not
 * busy, takes the waiting version, or else resets the service worker once.
 * It never loops: one hard reload per deployed build.
 */
export async function reconcileBuild(env: StaleBuildEnv): Promise<StaleOutcome> {
  const latest = await env.latestId();
  if (latest === null) return "unknown";
  if (latest === env.runningId) return "current";
  if (env.isBusy()) return "busy";
  if (env.applyWaiting()) return "applied";
  if (env.triedFor() === latest) return "gave-up";
  env.markTried(latest);
  await env.hardReload();
  return "reloaded";
}
