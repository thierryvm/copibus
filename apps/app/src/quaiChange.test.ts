import { describe, expect, it } from "vitest";
import { driveSteps, haversine, type LatLon, type StopTime } from "@copibus/core";
import { quaiChange, quaiRun, trackQuai, type QuaiTrack } from "./quaiChange.ts";

const h = (hh: number, mm: number) => hh * 3600 + mm * 60;
const stop = (id: string, quai: string | null, [lat, lon]: LatLon, at: number): StopTime => ({
  stop: { id, name: "LIEGE Gare des Guillemins", lat, lon, quai, parent: "guillemins", parent_name: "Guillemins" },
  arrival: at,
  departure: at,
  dist_m: 0,
});
const C: LatLon = [50.625773, 5.565932];
const D: LatLon = [50.625549, 5.566214];
/** The way from C to D, round the Place des Guillemins (deadheads.json). */
const loop: readonly LatLon[] = [C, [50.625963, 5.565819], [50.626033, 5.565875], [50.626121, 5.56601], [50.626208, 5.565967], [50.626242, 5.565834], [50.626194, 5.565705], [50.626027, 5.565651], [50.625874, 5.565739], [50.625734, 5.565975], D];
const far: LatLon = [50.6, 5.58];
const leg = (course: string, stops: readonly StopTime[]) => ({ course, title: course, line: [far, C], stops });
const steps = driveSteps([
  leg("64-16", [stop("x", null, far, h(17, 40)), stop("C", "C", C, h(18, 21))]),
  leg("64-17", [stop("D", "D", D, h(19, 9)), stop("x", null, far, h(19, 50))]),
]);
const change = steps.findIndex((s) => s.kind === "transfer" && quaiChange(s) !== null);
const run = quaiRun(steps, change, () => loop);
const drive = (fixes: readonly (readonly [LatLon, number])[]): QuaiTrack | null => {
  if (!run) throw new Error("no run");
  return fixes.reduce<QuaiTrack | null>((t, [pos, still]) => trackQuai(t, run, pos, still), null);
};
const round = loop.map((p) => [p, 0] as const);

describe("the change of quai at the Guillemins", () => {
  it("is watched from the course before it, and only when the loop can be told from GPS noise", () => {
    expect(haversine(C, D)).toBeLessThan(35);
    expect(run?.step).toBe(change);
    expect(quaiRun(steps, change - 1, () => loop)?.step).toBe(change);
    expect(quaiRun(steps, change + 1, () => loop)).toBeNull();
    expect(quaiRun(steps, change, () => [C, D])).toBeNull();
    expect(quaiRun(steps, change, () => null)).toBeNull();
  });

  it("is over once the bus unloaded, went round and stands at quai D (22/12, 19:04)", () => {
    expect(drive([[C, 4_000], ...round])?.phase).toBe("turned");
    expect(drive([[C, 4_000], ...round, [D, 6_000]])?.phase).toBe("there");
    expect(drive([[C, 4_000], ...round, [[50.6257, 5.56603], 6_000]])?.phase).toBe("there");
  });

  it("never takes a bus at quai C, or queuing behind it, for one at quai D", () => {
    const queuing: LatLon = [50.62562, 5.56608];
    expect(haversine(queuing, D)).toBeLessThan(haversine(queuing, C));
    expect(drive([[queuing, 40 * 60_000]])?.phase).toBe("unloaded");
    expect(drive([[C, 4_000], [queuing, 60_000], [D, 60_000]])?.phase).toBe("unloaded");
  });

  it("does not count the roundabout driven before unloading", () => {
    expect(drive([...round, [C, 10_000]])?.phase).toBe("unloaded");
  });
});
