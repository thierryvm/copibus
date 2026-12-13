/**
 * Roundabout exit counting from Valhalla `trace_attributes` edges.
 *
 * Valhalla's own `roundabout_exit_count` counts every outbound edge on the
 * ring, private driveways included: at Embourg (N30) a house driveway made
 * Ève announce "2e sortie" where a driver sees the first exit. This counts
 * only the arms a driver reads as exits: roads the bus could drive out on.
 */

import { haversine, type LatLon } from "./geo.ts";

/** A side edge met at a node, as `trace_attributes` describes it. */
export interface TraceIntersectingEdge {
  /** "forward" or "both": drivable away from the node. "backward": entry only. */
  readonly driveability?: string;
  readonly use?: string;
  readonly road_class?: string;
  readonly begin_heading?: number;
}

/** One matched edge, as `trace_attributes` describes it. */
export interface TraceEdge {
  readonly roundabout?: boolean;
  readonly begin_shape_index?: number;
  readonly end_shape_index?: number;
  readonly use?: string;
  readonly way_id?: number;
  readonly end_node?: { readonly intersecting_edges?: readonly TraceIntersectingEdge[] };
}

/** One drive through a roundabout. */
export interface RoundaboutPass {
  /** Shape index where the bus enters the ring. */
  readonly entryShapeIndex: number;
  /** Shape index where the bus leaves the ring. */
  readonly exitShapeIndex: number;
  /**
   * Exit to announce, counted from the entry: 1 is the first road out.
   * Undefined when the trace starts or ends on the ring, so the count is unknown.
   */
  readonly exit: number | undefined;
  /** Outbound arms passed but not counted (driveways, parking aisles…). */
  readonly skipped: readonly TraceIntersectingEdge[];
}

/**
 * Uses a driver counts as a roundabout exit. Everything else (driveway,
 * parking_aisle, drive_through, alley, emergency_access, track, footway,
 * cycleway, path…) is not an exit a bus driver would count.
 */
const COUNTED_USES = new Set(["road", "ramp", "turn_channel", "living_street", "service_road", "culdesac", "bus", "other"]);

const drivesOut = (x: TraceIntersectingEdge): boolean => x.driveability === "forward" || x.driveability === "both";

/** True when a side edge is an exit a driver counts. */
export function isCountedExit(x: TraceIntersectingEdge): boolean {
  return drivesOut(x) && x.use !== undefined && COUNTED_USES.has(x.use);
}

/**
 * Finds every run of ring edges in a matched trace and counts the exit the
 * bus takes. Exits are read at the end node of each ring edge but the last:
 * the entry node lies behind the bus, and the last node is where it leaves.
 */
export function roundaboutPasses(edges: readonly TraceEdge[]): RoundaboutPass[] {
  const passes: RoundaboutPass[] = [];
  let i = 0;
  while (i < edges.length) {
    if (!edges[i]?.roundabout) {
      i++;
      continue;
    }
    const start = i;
    while (i < edges.length && edges[i]?.roundabout) i++;
    const ring = edges.slice(start, i);
    let counted = 0;
    const skipped: TraceIntersectingEdge[] = [];
    for (const edge of ring.slice(0, -1)) {
      for (const x of edge.end_node?.intersecting_edges ?? []) {
        if (isCountedExit(x)) counted++;
        else if (drivesOut(x)) skipped.push(x);
      }
    }
    const partial = start === 0 || i === edges.length;
    passes.push({
      entryShapeIndex: ring[0]?.begin_shape_index ?? 0,
      exitShapeIndex: ring[ring.length - 1]?.end_shape_index ?? 0,
      exit: partial ? undefined : counted + 1,
      skipped,
    });
  }
  return passes;
}

/**
 * Pairs roundabout maneuvers with rings in route order. Each call takes the
 * position of the next roundabout maneuver and returns the first ring, at or
 * after the last one used, whose entry lies within `maxGapM`. Matching in
 * order keeps a route that drives the same ring twice, or two rings a few
 * metres apart (double roundabouts), from reusing the wrong pass.
 */
export function ringMatcher<R extends { readonly at: LatLon }>(rings: readonly R[], maxGapM: number): (at: LatLon) => R | undefined {
  let cursor = 0;
  return (at) => {
    for (let i = cursor; i < rings.length; i++) {
      const ring = rings[i] as R;
      if (haversine(ring.at, at) <= maxGapM) {
        cursor = i + 1;
        return ring;
      }
    }
    return undefined;
  };
}
