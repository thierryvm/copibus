import { describe, expect, it } from "vitest";
import { planRows, rowProblem, rowsToDays } from "./PlanEditor.tsx";

// The week of Thierry's screenshot (2026-12-19): JF38 on the 25th is read as "| re", so that day is missing.
const read = [
  { ymd: "20261220", off: "MALRH" },
  { ymd: "20261221", service: "202", start: "06:23", end: "19:35" },
  { ymd: "20261222", service: "203", start: "12:10", end: "19:55" },
  { ymd: "20261223", service: "203", start: "12:10", end: "19:55" },
  { ymd: "20261224", service: "202", start: "06:23", end: "19:35" },
  { ymd: "20261226", off: "RH" },
  { ymd: "20261227", service: "201", start: "08:24", end: "20:20" },
];

describe("planRows", () => {
  it("shows every day of the range, the one not read left to fill in", () => {
    const rows = planRows(read, "20261219");
    expect(rows.map((r) => r.ymd)).toEqual(["20261220", "20261221", "20261222", "20261223", "20261224", "20261225", "20261226", "20261227"]);
    expect(rows[5]?.kind).toBe("empty");
  });
  it("gives 7 empty days from today for a week typed by hand", () => {
    const rows = planRows([], "20261228");
    expect(rows).toHaveLength(7);
    expect(rows.every((r) => r.kind === "empty")).toBe(true);
    expect(rows.at(-1)?.ymd).toBe("20270103");
  });
});

describe("rowProblem and rowsToDays", () => {
  it("saves the completed week, JF38 typed by the driver", () => {
    const rows = planRows(read, "20261219").map((r) => (r.ymd === "20261225" ? { ...r, kind: "off" as const, off: "JF38" } : r));
    expect(rows.map(rowProblem).every((p) => p === null)).toBe(true);
    expect(rowsToDays(rows)).toHaveLength(8);
    expect(rowsToDays(rows)[5]).toEqual({ ymd: "20261225", off: "JF38" });
  });
  it("leaves empty days out and refuses half-typed ones", () => {
    const base = { ymd: "20261221", service: "", start: "", end: "", off: "" };
    expect(rowsToDays([{ ...base, kind: "empty" }])).toEqual([]);
    expect(rowProblem({ ...base, kind: "service" })).toMatch(/Numéro/);
    expect(rowProblem({ ...base, kind: "service", service: "202", start: "06:23" })).toMatch(/deux heures/);
    expect(rowProblem({ ...base, kind: "service", service: "202" })).toBeNull();
    expect(rowProblem({ ...base, kind: "off", off: "" })).toMatch(/Code/);
  });
});
