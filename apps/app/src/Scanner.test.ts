import { describe, expect, it } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { addToImport } from "./Scanner.tsx";

const version = (id: string, days: DutyVersion["days"]): DutyVersion => ({
  id,
  service: "205",
  days,
  dayCode: "N3",
  entries: [
    { start: "06:43", kind: "HLP", place: "Banneux.Dépôt", vehicle: null },
    { start: "13:44", kind: "end", place: "Banneux.Dépôt", vehicle: null },
  ],
});

describe("addToImport", () => {
  it("replaces a version that would clash, not only one with the same id", () => {
    const first = addToImport(null, version("205-OLD", [1, 2, 4, 5]));
    const next = JSON.parse(addToImport(first, version("205-NSA", [1, 2, 4, 5]))) as { versions: DutyVersion[] };
    expect(next.versions.map((v) => v.id)).toEqual(["205-NSA"]);
  });
  it("keeps versions for other days", () => {
    const first = addToImport(null, version("205-NS3", [3]));
    const next = JSON.parse(addToImport(first, version("205-NSA", [1, 2, 4, 5]))) as { versions: DutyVersion[] };
    expect(next.versions.map((v) => v.id).sort()).toEqual(["205-NS3", "205-NSA"]);
  });
  it("refuses to overwrite an unreadable file", () => {
    expect(() => addToImport("{broken", version("205-NSA", [1]))).toThrow();
  });
});
