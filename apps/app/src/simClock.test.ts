import { describe, expect, it } from "vitest";
import { SIM_SPEEDS, nextSimSpeed, simSeconds, withSpeed } from "./simClock.ts";

describe("simulation clock", () => {
  it("runs `speed` times faster than the real clock", () => {
    const sim = { base: 6 * 3600, t0: 1000, speed: 8 };
    expect(simSeconds(sim, 1000)).toBe(6 * 3600);
    expect(simSeconds(sim, 11_000)).toBe(6 * 3600 + 80);
  });

  it("keeps the same moment when the speed changes, and stands still when paused", () => {
    const sim = { base: 100, t0: 0, speed: 4 };
    const faster = withSpeed(sim, 32, 10_000);
    expect(simSeconds(faster, 10_000)).toBe(140);
    expect(simSeconds(faster, 11_000)).toBe(172);
    const paused = withSpeed(faster, 0, 11_000);
    expect(simSeconds(paused, 60_000)).toBe(172);
  });

  it("cycles through the speeds, back to the first", () => {
    expect(nextSimSpeed(8)).toBe(16);
    expect(nextSimSpeed(SIM_SPEEDS[SIM_SPEEDS.length - 1] ?? 32)).toBe(SIM_SPEEDS[0]);
    expect(SIM_SPEEDS).toContain(nextSimSpeed(0));
  });
});
