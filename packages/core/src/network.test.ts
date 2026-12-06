import { describe, expect, it } from "vitest";

import {
  LINE_PACKAGE_FORMAT,
  afterMidnightTrips,
  decodePolyline,
  feedCovers,
  parseLinePackage,
  parseNetworkIndex,
  previousServiceDate,
  serviceRunsOn,
  toServiceDate,
  tripsOn,
  weekdayOf,
  type LinePackage,
  type Service,
} from "./network.ts";

// Services copied from the TEC feed 20261124, line 64 (Christmas 2026).
const holidayWeek: Service = {
  id: "gc:tec:L_PA_2026-26_LG_VA-Sem-Vac-12",
  days: "1111100",
  start: "20261221",
  end: "20261230",
  add: [],
  remove: ["20261224", "20261225"],
};
const christmasDay: Service = {
  id: "gc:tec:L_PA_2026-26_LG_FE-Dimanche-12",
  days: "0000001",
  start: "20261225",
  end: "20261225",
  add: ["20261225"],
  remove: [],
};
const schoolWeek: Service = {
  id: "gc:tec:L_PA_2026-26_LG_N3-Sem-N-3-12",
  days: "1101100",
  start: "20261201",
  end: "20261218",
  add: [],
  remove: [],
};

describe("weekdayOf", () => {
  it("reads calendar dates without a time zone", () => {
    expect(weekdayOf("20261207")).toBe(1); // Monday
    expect(weekdayOf("20261209")).toBe(3); // Wednesday
    expect(weekdayOf("20261225")).toBe(5); // Friday
    expect(weekdayOf("20261227")).toBe(7); // Sunday
  });

  it("rejects malformed dates", () => {
    expect(() => weekdayOf("2026-12-07")).toThrow(RangeError);
  });
});

describe("serviceRunsOn", () => {
  it("follows the weekly pattern inside the validity range", () => {
    expect(serviceRunsOn(schoolWeek, "20261207")).toBe(true); // Monday
    expect(serviceRunsOn(schoolWeek, "20261209")).toBe(false); // Wednesday is not in 1101100
    expect(serviceRunsOn(schoolWeek, "20261212")).toBe(false); // Saturday
  });

  it("does not run outside its range", () => {
    expect(serviceRunsOn(schoolWeek, "20261130")).toBe(false);
    expect(serviceRunsOn(schoolWeek, "20261221")).toBe(false);
  });

  it("drops removed dates even on a running weekday", () => {
    expect(serviceRunsOn(holidayWeek, "20261223")).toBe(true); // Wednesday
    expect(serviceRunsOn(holidayWeek, "20261224")).toBe(false); // Thursday, removed
    expect(serviceRunsOn(holidayWeek, "20261225")).toBe(false); // Friday, removed
  });

  it("adds dates the weekly pattern does not cover", () => {
    expect(serviceRunsOn(christmasDay, "20261225")).toBe(true); // Friday on a Sunday timetable
    expect(serviceRunsOn(christmasDay, "20261227")).toBe(false); // Sunday, outside the range
  });

  it("runs only on added dates when there is no weekly pattern", () => {
    const datesOnly: Service = { id: "x", days: null, start: null, end: null, add: ["20261226"], remove: [] };
    expect(serviceRunsOn(datesOnly, "20261226")).toBe(true);
    expect(serviceRunsOn(datesOnly, "20261227")).toBe(false);
  });
});

describe("toServiceDate", () => {
  it("formats the local calendar day", () => {
    expect(toServiceDate(new Date(2026, 11, 5, 23, 59))).toBe("20261205");
    expect(toServiceDate(new Date(2027, 0, 1, 0, 1))).toBe("20270101");
  });
});

describe("decodePolyline", () => {
  it("decodes the reference example", () => {
    expect(decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@")).toEqual([
      [38.5, -120.2],
      [40.7, -120.95],
      [43.252, -126.453],
    ]);
  });

  it("rejects a truncated string", () => {
    expect(() => decodePolyline("_p~iF~ps|U_")).toThrow(RangeError);
  });
});

function samplePackage(): LinePackage {
  return {
    format: LINE_PACKAGE_FORMAT,
    source: {
      operator: "TEC",
      attribution: "Source : TEC – Open Data, via Belgian Mobility Company",
      portal_url: "https://data.belgianmobility.io",
      licence: "CC BY 4.0",
      licence_url: "https://creativecommons.org/licenses/by/4.0/",
      modified: "modified",
      feed_version: "20261124",
      feed_start: "20261124",
      feed_end: "20270209",
    },
    route: { id: "gr:tec:L0064-24183", short_name: "64", long_name: "Liège - Banneux - Aywaille", color: "FFCD00", text_color: "000000" },
    stops: [
      { id: "a", name: "BANNEUX Eglise", lat: 50.54, lon: 5.75, quai: null, parent: null, parent_name: null },
      { id: "b", name: "AYWAILLE Gare SNCB", lat: 50.48, lon: 5.67, quai: "1", parent: null, parent_name: null },
    ],
    patterns: [{ dir: 0, stops: ["a", "b"], dist_m: [0, 9000], shape: "_p~iF~ps|U_ulLnnqC" }],
    time_profiles: [[0, [900, 60]]],
    headsigns: ["AYWAILLE Gare SNCB"],
    services: [schoolWeek, holidayWeek, christmasDay],
    trips_columns: ["pattern", "profile", "start_s", "service", "headsign", "block_id", "trip_id", "short_name"],
    trips: [
      [0, 0, 86_100, 0, 0, "B1", "late", "47"], // 23:55, arrives past midnight
      [0, 0, 25_920, 0, 0, "B1", "early", "3"], // 07:12
      [0, 0, 30_000, 2, 0, "B2", "christmas", null],
    ],
  };
}

describe("tripsOn", () => {
  it("keeps only running trips, sorted, with absolute times", () => {
    const trips = tripsOn(samplePackage(), "20261207");
    expect(trips.map((t) => t.id)).toEqual(["early", "late"]);
    const lastStop = trips[1]?.times[1];
    expect(lastStop?.arrival).toBe(87_000); // 24:10, still the 7 December service day
    expect(lastStop?.departure).toBe(87_060);
    expect(trips[1]?.headsign).toBe("AYWAILLE Gare SNCB");
    expect(lastStop?.stop.quai).toBe("1");
  });

  it("carries the course number printed on service sheets", () => {
    const trips = tripsOn(samplePackage(), "20261207");
    expect(trips.map((t) => t.shortName)).toEqual(["3", "47"]);
    expect(tripsOn(samplePackage(), "20261225")[0]?.shortName).toBeNull();
  });

  it("switches to the holiday timetable on Christmas Day", () => {
    expect(tripsOn(samplePackage(), "20261225").map((t) => t.id)).toEqual(["christmas"]);
  });

  it("returns nothing on a day without service", () => {
    expect(tripsOn(samplePackage(), "20261212")).toEqual([]);
  });
});

describe("previousServiceDate", () => {
  it("steps back across month and year ends", () => {
    expect(previousServiceDate("20261208")).toBe("20261207");
    expect(previousServiceDate("20261201")).toBe("20261130");
    expect(previousServiceDate("20270101")).toBe("20261231");
    expect(previousServiceDate("20280301")).toBe("20280229");
  });
});

describe("afterMidnightTrips", () => {
  it("at 00:30 keeps yesterday's trip still running past midnight", () => {
    // 8 December, 00:30: the 23:55 trip of 7 December arrives at 24:10.
    const trips = afterMidnightTrips(samplePackage(), "20261208");
    expect(trips.map((t) => t.id)).toEqual(["late"]);
    expect(trips[0]?.times[1]?.arrival).toBe(87_000);
  });

  it("returns nothing when yesterday had no night trip", () => {
    // 13 December: 12 December (Saturday) has no service at all.
    expect(afterMidnightTrips(samplePackage(), "20261213")).toEqual([]);
  });
});

describe("feedCovers", () => {
  it("flags dates outside the published timetable", () => {
    const { source } = samplePackage();
    expect(feedCovers(source, "20261205")).toBe(true);
    expect(feedCovers(source, "20270210")).toBe(false);
  });
});

describe("parseLinePackage", () => {
  it("accepts a well-formed package", () => {
    const pkg = samplePackage();
    expect(parseLinePackage(JSON.parse(JSON.stringify(pkg)))).toEqual(pkg);
  });

  it("rejects an unknown format", () => {
    expect(() => parseLinePackage({ ...samplePackage(), format: "copibus-line-package/0-spike" })).toThrow(TypeError);
  });

  it("rejects a trip pointing at a missing service", () => {
    const pkg = samplePackage();
    const bad = { ...pkg, trips: [[0, 0, 100, 9, 0, "B", "t", null]] };
    expect(() => parseLinePackage(bad)).toThrow(/references/);
  });

  it("rejects a profile that does not match its pattern", () => {
    const pkg = samplePackage();
    expect(() => parseLinePackage({ ...pkg, time_profiles: [[0]] })).toThrow(/profile/);
  });

  it("rejects a package from the previous format, without course numbers", () => {
    const pkg = samplePackage();
    const old = {
      ...pkg,
      format: "copibus-line-package/1",
      trips_columns: pkg.trips_columns.slice(0, 7),
      trips: pkg.trips.map((t) => t.slice(0, 7)),
    };
    expect(() => parseLinePackage(old)).toThrow(/unknown format/);
    expect(() => parseLinePackage({ ...old, format: LINE_PACKAGE_FORMAT })).toThrow(/trips_columns/);
  });

  it("rejects a course number that is empty or not text", () => {
    const pkg = samplePackage();
    for (const shortName of ["", 3]) {
      const trips = [[0, 0, 100, 0, 0, "B", "t", shortName]];
      expect(() => parseLinePackage({ ...pkg, trips })).toThrow(/short_name/);
    }
  });

  it("rejects a trip row missing its course column", () => {
    const pkg = samplePackage();
    expect(() => parseLinePackage({ ...pkg, trips: [[0, 0, 100, 0, 0, "B", "t"]] })).toThrow(/trip row/);
  });

  it("rejects a pattern without stops", () => {
    const pkg = samplePackage();
    const patterns = pkg.patterns.map((p) => ({ ...p, stops: [], dist_m: [] }));
    expect(() => parseLinePackage({ ...pkg, patterns, trips: [] })).toThrow(/empty pattern/);
  });

  it("rejects a pattern with an unknown stop", () => {
    const pkg = samplePackage();
    const patterns = pkg.patterns.map((p) => ({ ...p, stops: ["a", "zz"] }));
    expect(() => parseLinePackage({ ...pkg, patterns })).toThrow(/unknown stop/);
  });

  it("rejects a time offset written as text", () => {
    const pkg = samplePackage();
    expect(() => parseLinePackage({ ...pkg, time_profiles: [[0, ["900", 60]]] })).toThrow(/time profile/);
  });

  it("rejects a trip index that is not a whole number", () => {
    const pkg = samplePackage();
    expect(() => parseLinePackage({ ...pkg, trips: [["0", 0, 100, 0, 0, "B", "t", null]] })).toThrow(/indexes/);
    expect(() => parseLinePackage({ ...pkg, trips: [[0.5, 0, 100, 0, 0, "B", "t", null]] })).toThrow(/indexes/);
  });

  it("rejects a headsign that is not text", () => {
    const pkg = samplePackage();
    expect(() => parseLinePackage({ ...pkg, headsigns: [{ toString: "x" }] })).toThrow(/headsign/);
  });

  it("rejects a colour that could inject CSS", () => {
    const pkg = samplePackage();
    const route = { ...pkg.route, color: "red;background:url(x)" };
    expect(() => parseLinePackage({ ...pkg, route })).toThrow(/route color/);
  });
});

describe("parseNetworkIndex", () => {
  const index = () => {
    const { source, route } = samplePackage();
    return {
      format: LINE_PACKAGE_FORMAT,
      source,
      lines: [{ route_id: route.id, short_name: "64", long_name: route.long_name, color: "FFCD00", text_color: "000000", file: "lines/gr_tec_L0064-24183.json" }],
    };
  };

  it("accepts the generated index", () => {
    expect(parseNetworkIndex(index()).lines[0]?.route_id).toBe("gr:tec:L0064-24183");
  });

  it("refuses files outside lines/", () => {
    for (const file of ["https://evil.example/x.json", "/lines/a.json", "lines/../index.json", "lines/a/b.json"]) {
      const base = index();
      const bad = { ...base, lines: base.lines.map((l) => ({ ...l, file })) };
      expect(() => parseNetworkIndex(bad)).toThrow(/index file/);
    }
  });

  it("refuses a colour that is not six hex digits", () => {
    const base = index();
    const bad = { ...base, lines: base.lines.map((l) => ({ ...l, text_color: "000;x" })) };
    expect(() => parseNetworkIndex(bad)).toThrow(/text_color/);
  });

  it("refuses an empty network", () => {
    expect(() => parseNetworkIndex({ ...index(), lines: [] })).toThrow(/index lines/);
  });
});
