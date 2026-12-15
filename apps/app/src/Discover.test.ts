import { describe, expect, it } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { discoverHref, groupByService, versionFromHash } from "./Discover.tsx";

describe("discover a service", () => {
  it("reads the version from the URL and builds the link back", () => {
    expect(versionFromHash("#/discover")).toBeNull();
    expect(versionFromHash("#/discover?v=204-NSA")).toBe("204-NSA");
    expect(versionFromHash(discoverHref("201-NT7-FE"))).toBe("201-NT7-FE");
    expect(discoverHref()).toBe("#/discover");
  });

  it("groups the versions by service, every version kept", () => {
    const v = (id: string) => ({ id, service: id.split("-")[0] }) as unknown as DutyVersion;
    const groups = groupByService([v("201-NSA"), v("204-NSA"), v("201-NS3")]);
    expect(groups.map((g) => g.service)).toEqual(["201", "204"]);
    expect(groups[0]?.versions.map((x) => x.id)).toEqual(["201-NSA", "201-NS3"]);
  });
});
