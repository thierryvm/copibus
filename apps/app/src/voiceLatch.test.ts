import { describe, expect, it } from "vitest";
import { GPS_LOST_TIMING, OPEN_LATCH, OFF_ROUTE_TIMING, stepLatch, type Latch, type LatchTiming } from "./voiceLatch.ts";

/** Feeds the latch one look per second; returns the seconds at which it spoke. */
function run(pattern: readonly boolean[], timing: LatchTiming): number[] {
  let latch: Latch = OPEN_LATCH;
  const spoke: number[] = [];
  pattern.forEach((active, s) => {
    const r = stepLatch(latch, active, s * 1000, timing);
    latch = r.latch;
    if (r.announce) spoke.push(s);
  });
  return spoke;
}

const repeat = (v: boolean, n: number) => Array<boolean>(n).fill(v);

describe("stepLatch", () => {
  it("never speaks for a GPS that flickers vague for a few seconds", () => {
    const flicker = Array.from({ length: 120 }, (_, s) => s % 10 < 4);
    expect(run(flicker, GPS_LOST_TIMING)).toEqual([]);
  });

  it("speaks once when the signal stays lost", () => {
    expect(run(repeat(true, 60), GPS_LOST_TIMING)).toEqual([15]);
  });

  it("does not repeat a lost signal that comes back briefly", () => {
    const p = [...repeat(true, 20), ...repeat(false, 10), ...repeat(true, 30)];
    expect(run(p, GPS_LOST_TIMING)).toEqual([15]);
  });

  it("speaks again once the signal stayed good for a minute", () => {
    const p = [...repeat(true, 20), ...repeat(false, 61), ...repeat(true, 20)];
    expect(run(p, GPS_LOST_TIMING)).toEqual([15, 96]);
  });

  it("says a real wrong turn after a few seconds, never a stray point", () => {
    expect(run([false, true, false, false, true, false], OFF_ROUTE_TIMING)).toEqual([]);
    expect(run(repeat(true, 10), OFF_ROUTE_TIMING)).toEqual([4]);
  });
});
