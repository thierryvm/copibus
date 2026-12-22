/** What the "Chercher une mise à jour" button needs from the browser, so tests can stand in for it. */
export interface ManualUpdateEnv {
  readonly runningId: string;
  /** The id of the deployed build, or null when it cannot be read. */
  readonly latestId: () => Promise<string | null>;
  /** Settles once the new version is downloaded, or could not be. */
  readonly download: () => Promise<void>;
  /** Switches to the new version: the page reloads. */
  readonly apply: () => Promise<void>;
  /** Starts a one-shot timer and returns its cancellation. */
  readonly after: (ms: number, listener: () => void) => () => void;
}

export type ManualUpdateOutcome = "current" | "offline" | "slow" | "applying";

/** Past this the button answers instead of spinning; the browser goes on downloading. */
export const DOWNLOAD_TIMEOUT_MS = 60_000;

/**
 * The driver asks for the latest version. The new one is downloaded before the
 * switch, so a weak network never leaves the app half updated.
 */
export async function runManualUpdate(env: ManualUpdateEnv, onFound: (latestId: string) => void): Promise<ManualUpdateOutcome> {
  const latest = await env.latestId();
  if (latest === null) return "offline";
  if (latest === env.runningId) return "current";
  onFound(latest);
  const inTime = await new Promise<boolean>((resolve) => {
    const cancel = env.after(DOWNLOAD_TIMEOUT_MS, () => resolve(false));
    const settled = () => {
      cancel();
      resolve(true);
    };
    env.download().then(settled, settled);
  });
  if (!inTime) return "slow";
  await env.apply();
  return "applying";
}
