import { describe, expect, it } from "vitest";
import type { DutyVersion } from "@copibus/core";
import { PREPARED_PREFIX, clock, combineDuties, currentStepIndex, parsePrepared, preparedKey, preparedSlot, stalePreparedKeys, versionsOverlap, weekDays, weeksBetween, withRetry, HttpError, isTransient } from "./data.ts";

describe("weeksBetween", () => {
  it("counts Monday-to-Monday weeks, so a Sunday's planning for the next days opens next week", () => {
    expect(weeksBetween("20261213", "20261220")).toBe(1);
    expect(weeksBetween("20261213", "20261213")).toBe(0);
    expect(weeksBetween("20261214", "20261220")).toBe(0);
    expect(weeksBetween("20261214", "20261207")).toBe(-1);
  });
});

describe("weekDays", () => {
  it("lists Monday to Sunday of the week holding a Tuesday", () => {
    expect(weekDays("20261208")).toEqual([
      "20261207",
      "20261208",
      "20261209",
      "20261210",
      "20261211",
      "20261212",
      "20261213",
    ]);
  });

  it("puts a Sunday at the end of its week, not the start of the next", () => {
    expect(weekDays("20261213")[0]).toBe("20261207");
    expect(weekDays("20261213")[6]).toBe("20261213");
  });

  it("crosses a month and a year boundary", () => {
    expect(weekDays("20270101")).toEqual([
      "20261228",
      "20261229",
      "20261230",
      "20261231",
      "20270101",
      "20270102",
      "20270103",
    ]);
  });

  it("keeps seven distinct dates over the autumn clock change", () => {
    const days = weekDays("20261025");
    expect(days[0]).toBe("20261019");
    expect(new Set(days).size).toBe(7);
    expect(days[6]).toBe("20261025");
  });
});

describe("clock", () => {
  it("shows times past midnight as a wall-clock time", () => {
    expect(clock("24:35")).toBe("00:35");
    expect(clock("05:44")).toBe("05:44");
  });
});

describe("currentStepIndex", () => {
  const starts = [6 * 3600, 7 * 3600, null, 9 * 3600];
  it("opens the first step before the day starts", () => {
    expect(currentStepIndex(starts, 5 * 3600, 12 * 3600)).toBe(0);
  });
  it("finds the step under way", () => {
    expect(currentStepIndex(starts, 7.5 * 3600, 12 * 3600)).toBe(1);
    expect(currentStepIndex(starts, 10 * 3600, 12 * 3600)).toBe(3);
  });
  it("goes back to the first step once the day is over", () => {
    expect(currentStepIndex(starts, 13 * 3600, 12 * 3600)).toBe(0);
  });
  it("handles a sheet without times", () => {
    expect(currentStepIndex([null, null], 8 * 3600, null)).toBe(0);
  });
});

describe("prepared day records", () => {
  it("keys a record by day, service and version", () => {
    expect(preparedKey("20261208", preparedSlot("203", "203-NSA"))).toBe(`${PREPARED_PREFIX}20261208:203:203-NSA`);
    // Two versions of one service on one day keep separate records.
    expect(preparedKey("20261208", preparedSlot("203", "203-NSA"))).not.toBe(preparedKey("20261208", preparedSlot("203", "203-NT7")));
  });
  it("reads a valid record and rejects anything else", () => {
    expect(parsePrepared('{"complete":true,"probes":["a"]}')).toEqual({ complete: true, probes: ["a"] });
    expect(parsePrepared(null)).toBeNull();
    expect(parsePrepared("not json")).toBeNull();
    expect(parsePrepared('{"complete":"yes","probes":[]}')).toBeNull();
    expect(parsePrepared('{"complete":true,"probes":[1]}')).toBeNull();
  });
  it("finds the records of past days only", () => {
    const keys = [preparedKey("20261207", "201"), preparedKey("20261208", "203"), preparedKey("20261209", "205"), "copibus.other"];
    expect(stalePreparedKeys(keys, "20261208")).toEqual([preparedKey("20261207", "201")]);
  });
});

describe("combineDuties", () => {
  const v = (id: string, service: string): DutyVersion => ({ id, service, days: [1], dayCode: "N3", entries: [] });
  const ok = (...versions: DutyVersion[]) => ({ state: "ok" as const, versions });

  it("keeps every shipped service when an old import lacks them", () => {
    const shipped = ok(v("201-NT7", "201"), v("203-20261208", "203"));
    const oldImport = ok(v("203-20261208", "203"), v("202-20261207", "202"));
    const { duties, added } = combineDuties(oldImport, shipped);
    expect(duties.state === "ok" && duties.versions.map((x) => x.id)).toEqual(["201-NT7", "203-20261208", "202-20261207"]);
    expect(added).toBe(1);
  });

  it("lets a version saved as an update of the sheet replace the shipped one", () => {
    const shipped = ok(v("203-NSA", "203"), v("201-NT7", "201"));
    const update = v("203-NSA-2", "203");
    const { duties } = combineDuties(ok(update), shipped, ["203-NSA-2"]);
    expect(duties.state === "ok" && duties.versions.map((x) => x.id)).toEqual(["201-NT7", "203-NSA-2"]);
    expect(combineDuties(ok(update), shipped).duties).toEqual(shipped);
  });

  it("lets the shipped version win over an imported one with the same id", () => {
    const shippedVersion = { ...v("203-20261208", "203"), validFrom: "fixed" };
    const { duties } = combineDuties(ok(v("203-20261208", "203")), ok(shippedVersion));
    expect(duties.state === "ok" && duties.versions).toEqual([shippedVersion]);
  });

  it("falls back on whichever side is usable", () => {
    const shipped = ok(v("201-NT7", "201"));
    expect(combineDuties({ state: "none" }, shipped)).toEqual({ duties: shipped, added: 0, importInvalid: false, standalone: false });
    expect(combineDuties(shipped, { state: "none" })).toEqual({ duties: shipped, added: 0, importInvalid: false, standalone: true });
  });

  it("keeps the shipped duties when the saved import is unreadable", () => {
    const shipped = ok(v("201-NT7", "201"));
    expect(combineDuties({ state: "invalid" }, shipped)).toEqual({ duties: shipped, added: 0, importInvalid: true, standalone: false });
    expect(combineDuties({ state: "invalid" }, { state: "none" })).toEqual({
      duties: { state: "invalid" },
      added: 0,
      importInvalid: true,
      standalone: false,
    });
  });

  it("drops an imported version that would make a shipped day ambiguous", () => {
    const shipped = ok(v("201-NSA", "201"));
    const clash = v("201-mine", "201"); // same service, day code and weekday
    const otherDay = { ...v("201-sat", "201"), days: [6] as const, dayCode: "SA" as const };
    const { duties, added } = combineDuties(ok(clash, otherDay), shipped);
    expect(duties.state === "ok" && duties.versions.map((x) => x.id)).toEqual(["201-NSA", "201-sat"]);
    expect(added).toBe(1);
  });

  it("keeps an imported version of another depot even with a shipped id", () => {
    const shipped = ok(v("204-NSA", "204"));
    const sprimont = { ...v("204-NSA", "204"), depot: "Sprimont" as const };
    const { duties, added } = combineDuties(ok(sprimont), shipped);
    expect(duties.state === "ok" && duties.versions).toEqual([v("204-NSA", "204"), sprimont]);
    expect(added).toBe(1);
  });

  it("keeps an imported version of another service even with a shipped id", () => {
    const shipped = ok({ ...v("X1", "201"), days: [7] as const, dayCode: "DI" as const });
    const { duties } = combineDuties(ok(v("X1", "202")), shipped);
    expect(duties.state === "ok" && duties.versions.map((x) => x.service)).toEqual(["201", "202"]);
  });
});

describe("versionsOverlap", () => {
  const base: DutyVersion = { id: "a", service: "201", days: [1, 2], dayCode: "N3", entries: [] };
  it("needs disjoint validity, weekdays or exact dates to tell versions apart", () => {
    expect(versionsOverlap(base, { ...base, id: "b", days: [2, 3] })).toBe(true);
    expect(versionsOverlap(base, { ...base, id: "b", days: [3] })).toBe(false);
    expect(versionsOverlap({ ...base, validTo: "20261218" }, { ...base, validFrom: "20261219" })).toBe(false);
    expect(versionsOverlap({ ...base, date: "20261213" }, { ...base, date: "20261213" })).toBe(true);
    expect(versionsOverlap({ ...base, date: "20261213" }, base)).toBe(false);
  });

  it("never treats the sheets of two depots as duplicates: the depot chosen in Moi keeps one", () => {
    expect(versionsOverlap(base, { ...base, id: "b", depot: "Sprimont" })).toBe(false);
    expect(versionsOverlap({ ...base, depot: "Sprimont" }, { ...base, id: "b", depot: "Sprimont" })).toBe(true);
  });
});

describe("withRetry", () => {
  const noWait = (waited: number[]) => (ms: number) => {
    waited.push(ms);
    return Promise.resolve();
  };

  it("returns the first success after transient failures", async () => {
    const waited: number[] = [];
    let calls = 0;
    const task = () => {
      calls += 1;
      return calls < 3 ? Promise.reject(new Error("offline")) : Promise.resolve("index");
    };
    await expect(withRetry(task, [1_000, 3_000], noWait(waited))).resolves.toBe("index");
    expect(calls).toBe(3);
    expect(waited).toEqual([1_000, 3_000]);
  });

  it("does not wait when the first attempt succeeds", async () => {
    const waited: number[] = [];
    await expect(withRetry(() => Promise.resolve(1), [1_000], noWait(waited))).resolves.toBe(1);
    expect(waited).toEqual([]);
  });

  it("rethrows the last error once every attempt failed", async () => {
    const waited: number[] = [];
    let calls = 0;
    const task = () => {
      calls += 1;
      return Promise.reject(new Error(`fail ${calls}`));
    };
    await expect(withRetry(task, [10, 20], noWait(waited))).rejects.toThrow("fail 3");
    expect(calls).toBe(3);
  });

  it("fails at once on a missing file, without waiting", async () => {
    const waited: number[] = [];
    let calls = 0;
    const task = () => {
      calls += 1;
      return Promise.reject(new HttpError(404));
    };
    await expect(withRetry(task, [1_000, 3_000], noWait(waited))).rejects.toThrow("HTTP 404");
    expect(calls).toBe(1);
    expect(waited).toEqual([]);
  });

  it("retries a server error until it passes", async () => {
    const waited: number[] = [];
    let calls = 0;
    const task = () => {
      calls += 1;
      return calls < 2 ? Promise.reject(new HttpError(503)) : Promise.resolve("ok");
    };
    await expect(withRetry(task, [1_000, 3_000], noWait(waited))).resolves.toBe("ok");
    expect(waited).toEqual([1_000]);
  });
});

describe("isTransient", () => {
  it("retries network faults, timeouts, throttling and server errors only", () => {
    expect(isTransient(new TypeError("Failed to fetch"))).toBe(true);
    expect(isTransient(new HttpError(500))).toBe(true);
    expect(isTransient(new HttpError(408))).toBe(true);
    expect(isTransient(new HttpError(429))).toBe(true);
    expect(isTransient(new HttpError(404))).toBe(false);
    expect(isTransient(new HttpError(403))).toBe(false);
  });
});
