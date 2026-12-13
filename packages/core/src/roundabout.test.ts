import { describe, expect, it } from "vitest";
import { isCountedExit, ringMatcher, roundaboutPasses, type TraceEdge, type TraceIntersectingEdge } from "./roundabout.ts";

// Real `trace_attributes` edges (local Valhalla, costing bus, map_snap) for the
// N30 roundabout at Embourg, trimmed to the fields the counter reads.

/** Line 65 towards Liège: the bus takes the first road out. */
const EMBOURG_NORTH: TraceEdge[] = [
  { roundabout: false, use: "road", way_id: 1061779786, begin_shape_index: 11, end_shape_index: 12, end_node: { intersecting_edges: [{ driveability: "backward", use: "road", road_class: "primary", begin_heading: 310 }] } },
  { roundabout: true, use: "road", way_id: 28524979, begin_shape_index: 12, end_shape_index: 14, end_node: { intersecting_edges: [{ driveability: "both", use: "driveway", road_class: "service_other", begin_heading: 110 }] } },
  { roundabout: true, use: "road", way_id: 28524979, begin_shape_index: 14, end_shape_index: 20, end_node: { intersecting_edges: [{ driveability: "forward", use: "road", road_class: "primary", begin_heading: 231 }] } },
  { roundabout: false, use: "road", way_id: 1061779787, begin_shape_index: 20, end_shape_index: 21, end_node: { intersecting_edges: [] } },
];

/** Line 65 towards Remouchamps: a secondary road comes first, the bus takes the second. */
const EMBOURG_SOUTH: TraceEdge[] = [
  { roundabout: false, use: "road", way_id: 1061779787, begin_shape_index: 0, end_shape_index: 1, end_node: { intersecting_edges: [{ driveability: "backward", use: "road", road_class: "primary", begin_heading: 165 }] } },
  { roundabout: true, use: "road", way_id: 346666307, begin_shape_index: 1, end_shape_index: 7, end_node: { intersecting_edges: [{ driveability: "both", use: "road", road_class: "secondary", begin_heading: 265 }] } },
  { roundabout: true, use: "road", way_id: 346666306, begin_shape_index: 7, end_shape_index: 12, end_node: { intersecting_edges: [{ driveability: "forward", use: "road", road_class: "primary", begin_heading: 63 }] } },
  { roundabout: false, use: "road", way_id: 1061779786, begin_shape_index: 12, end_shape_index: 13, end_node: { intersecting_edges: [{ use: "footway", road_class: "service_other", begin_heading: 122 }] } },
  { roundabout: false, use: "road", way_id: 321893286, begin_shape_index: 13, end_shape_index: 19, end_node: { intersecting_edges: [{ driveability: "forward", use: "road", road_class: "residential", begin_heading: 272 }] } },
];

/** What Valhalla's own count does: every arm that can be driven out on. */
function naiveExit(edges: readonly TraceEdge[]): number {
  const ring = edges.filter((e) => e.roundabout);
  let n = 0;
  for (const e of ring.slice(0, -1)) {
    for (const x of e.end_node?.intersecting_edges ?? []) {
      if (x.driveability === "forward" || x.driveability === "both") n++;
    }
  }
  return n + 1;
}

const arm = (over: Partial<TraceIntersectingEdge>): TraceIntersectingEdge => ({ driveability: "both", use: "road", road_class: "residential", ...over });
const road = (i: number, xs: TraceIntersectingEdge[] = []): TraceEdge => ({ roundabout: false, use: "road", begin_shape_index: i, end_shape_index: i + 1, end_node: { intersecting_edges: xs } });
const ring = (i: number, xs: TraceIntersectingEdge[] = []): TraceEdge => ({ roundabout: true, use: "road", begin_shape_index: i, end_shape_index: i + 1, end_node: { intersecting_edges: xs } });

describe("roundaboutPasses", () => {
  it("Embourg towards Liège: a house driveway is not an exit, so it is the first exit", () => {
    expect(naiveExit(EMBOURG_NORTH)).toBe(2); // the announcement Thierry heard
    const [pass, ...rest] = roundaboutPasses(EMBOURG_NORTH);
    expect(rest).toHaveLength(0);
    expect(pass?.exit).toBe(1);
    expect(pass?.entryShapeIndex).toBe(12);
    expect(pass?.exitShapeIndex).toBe(20);
    expect(pass?.skipped.map((x) => x.use)).toEqual(["driveway"]);
  });

  it("Embourg towards Remouchamps: the secondary road counts, so it is the second exit", () => {
    const passes = roundaboutPasses(EMBOURG_SOUTH);
    expect(passes).toHaveLength(1);
    expect(passes[0]?.exit).toBe(2);
    expect(passes[0]?.skipped).toEqual([]);
  });

  it("does not count entry-only arms or arms with no driveability", () => {
    const edges = [road(0), ring(1, [arm({ driveability: "backward" }), { use: "footway", road_class: "service_other" }]), ring(2), road(3)];
    expect(roundaboutPasses(edges)[0]?.exit).toBe(1);
  });

  it("skips parking aisles and drive-throughs but counts service roads", () => {
    const edges = [
      road(0),
      ring(1, [arm({ use: "parking_aisle" })]),
      ring(2, [arm({ use: "service_road", road_class: "service_other" })]),
      ring(3, [arm({ use: "drive_through" })]),
      ring(4),
      road(5),
    ];
    const [pass] = roundaboutPasses(edges);
    expect(pass?.exit).toBe(2);
    expect(pass?.skipped.map((x) => x.use)).toEqual(["parking_aisle", "drive_through"]);
  });

  it("ignores the arms at the node where the bus leaves the ring", () => {
    const edges = [road(0), ring(1, [arm({})]), ring(2, [arm({}), arm({})]), road(3)];
    expect(roundaboutPasses(edges)[0]?.exit).toBe(2);
  });

  it("gives no exit when the trace starts or ends on the ring", () => {
    expect(roundaboutPasses([ring(0, [arm({})]), ring(1), road(2)])[0]?.exit).toBeUndefined();
    expect(roundaboutPasses([road(0), ring(1, [arm({})]), ring(2)])[0]?.exit).toBeUndefined();
  });

  it("reports each ring of a double roundabout as its own pass", () => {
    const edges = [road(0), ring(1, [arm({})]), ring(2), road(3), ring(4), ring(5), road(6)];
    const passes = roundaboutPasses(edges);
    expect(passes.map((p) => [p.entryShapeIndex, p.exit])).toEqual([
      [1, 2],
      [4, 1],
    ]);
  });

  it("returns nothing for a trace without a roundabout", () => {
    expect(roundaboutPasses([road(0), road(1)])).toEqual([]);
  });
});

describe("isCountedExit", () => {
  it("counts drivable roads, not driveways or paths", () => {
    expect(isCountedExit(arm({}))).toBe(true);
    expect(isCountedExit(arm({ driveability: "forward", use: "ramp" }))).toBe(true);
    expect(isCountedExit(arm({ use: "driveway" }))).toBe(false);
    expect(isCountedExit(arm({ use: "cycleway" }))).toBe(false);
    expect(isCountedExit(arm({ driveability: "backward" }))).toBe(false);
  });
});

describe("isCountedExit, access", () => {
  it("skips a road the bus cannot drive out on", () => {
    expect(isCountedExit({ driveability: "none", use: "road" })).toBe(false);
    expect(isCountedExit({ driveability: "backward", use: "road" })).toBe(false);
  });
});

describe("ringMatcher", () => {
  // Two ring entries about 20 m apart, like a compact double roundabout.
  const first = { at: [50.5, 5.6] as const, exit: 1 };
  const second = { at: [50.50018, 5.6] as const, exit: 3 };

  it("gives each maneuver its own ring when two entries are close", () => {
    const match = ringMatcher([first, second], 30);
    expect(match([50.50001, 5.6])?.exit).toBe(1);
    expect(match([50.50017, 5.6])?.exit).toBe(3);
  });

  it("takes the second pass when the route drives the same ring twice", () => {
    const outbound = { at: [50.5, 5.6] as const, exit: 2 };
    const back = { at: [50.5, 5.6] as const, exit: 1 };
    const match = ringMatcher([outbound, back], 30);
    expect(match([50.5, 5.6])?.exit).toBe(2);
    expect(match([50.5, 5.6])?.exit).toBe(1);
  });

  it("finds nothing far away and does not use up a ring", () => {
    const match = ringMatcher([first, second], 30);
    expect(match([50.6, 5.6])).toBeUndefined();
    expect(match([50.5, 5.6])?.exit).toBe(1);
  });

  it("never goes back to a ring already used", () => {
    const match = ringMatcher([first], 30);
    expect(match([50.5, 5.6])?.exit).toBe(1);
    expect(match([50.5, 5.6])).toBeUndefined();
  });
});
