// The simulated iPhone, through Apple's `xcrun simctl`.
import { execFileSync, spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const simctl = (...args) => execFileSync("xcrun", ["simctl", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** Boots the newest iPhone of that name and returns its handle. */
export function bootIphone(name = "iPhone 17") {
  const { devices } = JSON.parse(simctl("list", "devices", "available", "-j"));
  const version = (runtime) => (/iOS-(\d+)-(\d+)/.exec(runtime) ?? []).slice(1).reduce((n, p) => n * 100 + Number(p), 0);
  const runtimes = Object.keys(devices).filter((r) => version(r) && devices[r].some((d) => d.name === name));
  const runtime = runtimes.sort((a, b) => version(b) - version(a))[0];
  if (!runtime) throw new Error(`No simulated ${name} on this machine`);
  const { udid, state } = devices[runtime].find((d) => d.name === name);
  if (state !== "Booted") simctl("boot", udid);
  simctl("bootstatus", udid, "-b");
  return {
    udid,
    label: `${name}, ${runtime.split(".").pop()}`,
    simctl,
    screenshot: (file) => simctl("io", udid, "screenshot", file),
    allowLocation: () => simctl("privacy", udid, "grant", "location", "com.apple.mobilesafari"),
    acceptLocation: async () => undefined,
    placeAt: ([lat, lon]) => simctl("location", udid, "set", `${lat},${lon}`),
    /** Drives along the points at `speed` m/s, one GPS fix a second; returns at once. */
    driveAlong: (points, speed) => simctl("location", udid, "start", `--speed=${speed}`, "--interval=1", ...points.map(([lat, lon]) => `${lat.toFixed(6)},${lon.toFixed(6)}`)),
    stopDriving: () => simctl("location", udid, "clear"),
    openSettings: () => simctl("launch", udid, "com.apple.Preferences"),
    openSafari: () => simctl("launch", udid, "com.apple.mobilesafari"),
  };
}

export async function startSafariDriver(port = 4444) {
  const child = spawn("safaridriver", ["-p", String(port)], { stdio: "inherit" });
  for (let i = 0; i < 240; i++) {
    try {
      if ((await fetch(`http://localhost:${port}/status`)).ok) return { port, stop: () => child.kill() };
    } catch {
      // Not listening yet.
    }
    await sleep(250);
  }
  child.kill();
  throw new Error("safaridriver did not start");
}
