import { describe, expect, it } from "vitest";
import { DUTY_FILE_FORMAT, dutyServices, parseDutyFile } from "./dutyFile.ts";

/** Invented service, shaped like a depot service sheet. */
const entries = () => [
  { start: "05:40", kind: "HLP", place: "Dépôt", vehicle: "7001", line: "X" },
  { start: "06:02", kind: "COM", place: "Gare", vehicle: "7001", line: "X", course: "65-12" },
  { start: "09:10", kind: "break", place: "Gare", vehicle: null },
  { start: "09:55", kind: "COM", place: "Gare", vehicle: "7002", course: "65-17" },
  { start: "25:05", kind: "end", place: "Dépôt", vehicle: null },
];

const version = (over: Record<string, unknown> = {}) => ({
  id: "999-tue",
  service: "999",
  days: [1, 2, 4, 5],
  dayCode: "N3",
  entries: entries(),
  ...over,
});

const file = (...versions: unknown[]) => ({ format: DUTY_FILE_FORMAT, versions });

describe("parseDutyFile", () => {
  it("reads a valid file", () => {
    const [v] = parseDutyFile(file(version({ validFrom: "20261201", validTo: "20270131" })));
    expect(v).toEqual({
      id: "999-tue",
      service: "999",
      days: [1, 2, 4, 5],
      dayCode: "N3",
      validFrom: "20261201",
      validTo: "20270131",
      entries: entries(),
    });
  });

  it("keeps the depot a sheet starts from", () => {
    const [v] = parseDutyFile(file(version({ depot: "Sprimont" })));
    expect(v?.depot).toBe("Sprimont");
  });

  it("keeps the depot whose catalogue holds the version, Banneux by default", async () => {
    const { catalogueOf, versionHome } = await import("./duty.ts");
    const [own] = parseDutyFile(file(version({})));
    const [other] = parseDutyFile(file(version({ id: "999-CB", home: "Comblain" })));
    expect(own && versionHome(own)).toBe("Banneux");
    expect(other?.home).toBe("Comblain");
    expect(catalogueOf([own, other].filter((v) => v !== undefined), "Comblain").map((v) => v.id)).toEqual(["999-CB"]);
    expect(() => parseDutyFile(file(version({ home: "Paris" })))).toThrow("versions[0].home");
  });

  it("keeps the working time and TD of the sheet, and refuses odd ones", () => {
    const [v] = parseDutyFile(file(version({ workTime: "07:58", dutyTime: "09:19" })));
    expect([v?.workTime, v?.dutyTime]).toEqual(["07:58", "09:19"]);
    expect(() => parseDutyFile(file(version({ workTime: "7h58" })))).toThrow(/workTime/);
    expect(() => parseDutyFile(file(version({ workTime: "09:19", dutyTime: "07:58" })))).toThrow(/dutyTime/);
  });
  it("refuses a depot it does not know", () => {
    expect(() => parseDutyFile(file(version({ depot: "Liège" })))).toThrow("versions[0].depot");
  });

  it("keeps a version read for one exact date", () => {
    const [v] = parseDutyFile(file(version({ id: "999-0303", days: [3], date: "20270303" })));
    expect(v?.date).toBe("20270303");
  });

  it.each([
    ["a wrong format marker", { format: "other", versions: [version()] }, "format"],
    ["an unknown top-level field", { ...file(version()), extra: 1 }, "file.extra"],
    ["no versions", file(), "versions"],
    ["an unknown version field", file(version({ vehicule: "1" })), "versions[0].vehicule"],
    ["a bad service number", file(version({ service: "20 3" })), "versions[0].service"],
    ["no weekdays", file(version({ days: [] })), "versions[0].days"],
    ["weekdays out of order", file(version({ days: [2, 1] })), "versions[0].days[1]"],
    ["a weekday 8", file(version({ days: [8] })), "versions[0].days[0]"],
    ["an unknown day code", file(version({ dayCode: "SP" })), "versions[0].dayCode"],
    ["an impossible date", file(version({ days: [1, 2, 3, 4, 5, 6, 7], date: "20270230" })), "versions[0].date"],
    ["a date off the day mask", file(version({ date: "20270303" })), "versions[0].date"],
    ["a reversed validity", file(version({ validFrom: "20270201", validTo: "20270101" })), "versions[0].validTo"],
    ["a duplicate id", file(version(), version()), "versions[1].id"],
  ])("rejects %s", (_, json, path) => {
    expect(() => parseDutyFile(json)).toThrow(`Invalid duty file: ${path} `);
  });

  it("keeps a note and rejects an empty or overlong one", () => {
    const withNote = (note: unknown) => {
      const e = entries();
      return file(version({ entries: [{ ...e[0], note }, ...e.slice(1)] }));
    };
    expect(parseDutyFile(withNote("Entrée par la cour, côté rue")).at(0)?.entries.at(0)?.note).toBe(
      "Entrée par la cour, côté rue",
    );
    expect(() => parseDutyFile(withNote(""))).toThrow(/note/);
    expect(() => parseDutyFile(withNote("x".repeat(201)))).toThrow(/note/);
    expect(() => parseDutyFile(withNote(42))).toThrow(/note/);
  });

  it("keeps the connections of a course and rejects malformed ones", () => {
    const withLinks = (connections: unknown, at = 1) => {
      const e: Record<string, unknown>[] = entries();
      e[at] = { ...e[at], connections };
      return file(version({ entries: e }));
    };
    const link = { at: "06:30", stop: "Gare", line: "165", trip: "217", time: "06:33", toward: "Hamoir" };
    expect(parseDutyFile(withLinks([link])).at(0)?.entries.at(1)?.connections).toEqual([link]);
    expect(() => parseDutyFile(withLinks([]))).toThrow(/connections/);
    expect(parseDutyFile(withLinks([{ ...link, waits: "driver" }])).at(0)?.entries.at(1)?.connections?.[0]?.waits).toBe("driver");
    expect(() => parseDutyFile(withLinks([{ ...link, waits: "me" }]))).toThrow(/waits/);
    expect(() => parseDutyFile(withLinks([{ ...link, at: "6h30" }]))).toThrow(/at/);
    expect(() => parseDutyFile(withLinks([{ ...link, line: "" }]))).toThrow(/line/);
    expect(() => parseDutyFile(withLinks([{ ...link, extra: 1 }]))).toThrow(/extra/);
    expect(() => parseDutyFile(withLinks([link], 0))).toThrow(/COM/);
    const noCourse: Record<string, unknown>[] = entries();
    const bare: Record<string, unknown> = { ...noCourse[1], connections: [link] };
    delete bare.course;
    noCourse[1] = bare;
    expect(() => parseDutyFile(file(version({ entries: noCourse })))).toThrow(/course number/);
  });

  it("keeps the film and the route mention of a course, and rejects a malformed or misplaced film", () => {
    const withFront = (extra: Record<string, unknown>, at = 1) => {
      const e: Record<string, unknown>[] = entries();
      e[at] = { ...e[at], ...extra };
      return file(version({ entries: e }));
    };
    const course = parseDutyFile(withFront({ film: "502", via: "Ninane" })).at(0)?.entries.at(1);
    expect(course).toMatchObject({ film: "502", via: "Ninane" });
    expect(parseDutyFile(withFront({ film: "2" })).at(0)?.entries.at(1)?.film).toBe("2");
    expect(() => parseDutyFile(withFront({ film: "4080" }))).toThrow(/film/);
    expect(() => parseDutyFile(withFront({ film: 502 }))).toThrow(/film/);
    expect(() => parseDutyFile(withFront({ via: "" }))).toThrow(/via/);
    // 408 is a line 64 film: never shown on a 65.
    expect(() => parseDutyFile(withFront({ film: "408" }))).toThrow(/line 64/);
    // Only a course carries a bus front.
    expect(() => parseDutyFile(withFront({ film: "2" }, 0))).toThrow(/COM/);
  });

  it("rejects lines out of time order", () => {
    const bad = entries();
    bad[2] = { ...bad[2], start: "06:00" } as (typeof bad)[number];
    expect(() => parseDutyFile(file(version({ entries: bad })))).toThrow("versions[0].entries[2].start");
  });

  it("rejects a service without its end line", () => {
    expect(() => parseDutyFile(file(version({ entries: entries().slice(0, 4) })))).toThrow(
      "versions[0].entries must end with the end of service",
    );
  });

  it("rejects an end line in the middle", () => {
    const bad = entries();
    bad[2] = { start: "09:10", kind: "end", place: "Gare", vehicle: null };
    expect(() => parseDutyFile(file(version({ entries: bad })))).toThrow("versions[0].entries[2] ends the service");
  });

  it.each([
    ["a bad time", { start: "6h02" }, "start"],
    ["a time two days later", { start: "48:00" }, "start"],
    ["an unknown kind", { kind: "PAUSE" }, "kind"],
    ["an empty place", { place: " " }, "place"],
    ["a missing vehicle field", { vehicle: undefined }, "vehicle"],
    ["a bad course", { course: "65 12" }, "course"],
    ["an unknown field", { carte: "verte" }, "carte"],
  ])("rejects a line with %s", (_, over, field) => {
    const bad: unknown[] = entries();
    bad[1] = { ...entries()[1], ...over };
    expect(() => parseDutyFile(file(version({ entries: bad })))).toThrow(`versions[0].entries[1].${field}`);
  });
});

describe("dutyServices", () => {
  it("lists each service number once, in natural order", () => {
    const versions = parseDutyFile(
      file(version({ id: "a", service: "203" }), version({ id: "b", service: "21" }), version({ id: "c", service: "203", days: [3], dayCode: "ME" })),
    );
    expect(dutyServices(versions)).toEqual(["21", "203"]);
  });
});
