import { describe, expect, it } from "vitest";

import { lineLength } from "./drive.ts";
import type { LatLon } from "./geo.ts";
import { nextStretchEnd, routeRevisits, splitRoute } from "./routeStretch.ts";

// About 111 m per 0.001° of latitude.
const up: LatLon[] = [
  [50.5, 5.7],
  [50.502, 5.7],
  [50.504, 5.7],
];
// East 330 m, up 440 m to a stop, back down the same street, then on east.
const outAndBack: LatLon[] = [
  [50.5, 5.7],
  [50.5, 5.703],
  [50.504, 5.703],
  [50.5, 5.703],
  [50.5, 5.706],
];
// A plus sign: the second branch crosses the first without retracing it.
const crossing: LatLon[] = [
  [50.5, 5.7],
  [50.504, 5.7],
  [50.504, 5.704],
  [50.502, 5.704],
  [50.502, 5.696],
];

describe("routeRevisits", () => {
  it("finds nothing on a line that never comes back", () => {
    expect(routeRevisits(up)).toEqual([]);
  });

  it("ignores a mere crossing", () => {
    expect(routeRevisits(crossing)).toEqual([]);
  });

  it("finds the way back down a street", () => {
    const r = routeRevisits(outAndBack);
    expect(r.length).toBeGreaterThan(10);
  });
});

describe("nextStretchEnd", () => {
  const r = routeRevisits(outAndBack);
  const turn = lineLength(outAndBack.slice(0, 3));

  it("stops the next stretch at the turning point", () => {
    const end = nextStretchEnd(r, null);
    expect(end).not.toBeNull();
    expect(Math.abs((end ?? 0) - turn)).toBeLessThan(25);
  });

  it("shows the way back as next once the bus has turned", () => {
    expect(nextStretchEnd(r, turn + 30)).toBeNull();
  });

  it("is null for a line without return", () => {
    expect(nextStretchEnd(routeRevisits(up), null)).toBeNull();
  });
});

describe("splitRoute", () => {
  it("cuts done, next and later end to end", () => {
    const total = lineLength(outAndBack);
    const parts = splitRoute(outAndBack, 100, 700);
    expect(lineLength(parts.done)).toBeCloseTo(100, 0);
    expect(lineLength(parts.next)).toBeCloseTo(600, 0);
    expect(lineLength(parts.later)).toBeCloseTo(total - 700, 0);
    expect(parts.next[0]).toEqual(parts.done.at(-1));
    expect(parts.later[0]).toEqual(parts.next.at(-1));
  });

  it("keeps everything next without an end", () => {
    const parts = splitRoute(outAndBack, null, null);
    expect(parts.done).toEqual([]);
    expect(parts.next).toEqual(outAndBack);
    expect(parts.later).toEqual([]);
  });
});
