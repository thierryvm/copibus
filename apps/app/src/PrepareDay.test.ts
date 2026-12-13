import { describe, expect, it } from "vitest";
import { routesFingerprint } from "./PrepareDay.tsx";

describe("routesFingerprint", () => {
  it("is the same for the same routes and changes when a route moves", () => {
    const a = [[[50.5, 5.7], [50.6, 5.8]]] as [number, number][][];
    const b = [[[50.5, 5.7], [50.6, 5.8]]] as [number, number][][];
    const moved = [[[50.5, 5.7], [50.6, 5.801]]] as [number, number][][];
    expect(routesFingerprint(a)).toBe(routesFingerprint(b));
    expect(routesFingerprint(moved)).not.toBe(routesFingerprint(a));
    expect(routesFingerprint([...a, ...b])).not.toBe(routesFingerprint(a));
  });
});
