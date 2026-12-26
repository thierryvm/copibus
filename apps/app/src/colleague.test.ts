import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { lineAnswer, meetingAnswer, meetingPlaces, parseLinePackage, parseNetworkIndex, readColleague, tripsOn, type FeedHistory, type LiveVehicle } from "@copibus/core";

const data = (file: string): unknown => JSON.parse(readFileSync(new URL(`../public/data/${file}`, import.meta.url), "utf8"));
const index = parseNetworkIndex(data("index.json"));
const pack = (line: string) => {
  const entry = [...index.lines, ...(index.partners ?? []), ...(index.neighbours ?? [])].find((l) => l.short_name === line);
  if (!entry) throw new Error(`no line ${line}`);
  return parseLinePackage(data(entry.file));
};

/** A school Tuesday, a quarter past five: the 362 and the 727 meet at Louveigné Tilleul. */
const DAY = "20270112";
const NOW = 17 * 3600 + 12 * 60;
const NOW_MS = Date.parse("2027-01-12T17:12:00+01:00");

const feedOf = (vehicles: LiveVehicle[]): FeedHistory => ({ now: { at: new Date(NOW_MS).toISOString(), vehicles }, before: null });
const moment = (feeds: FeedHistory | null) => ({ feeds, nowMs: NOW_MS, nowSec: NOW });

describe("the question asked for a colleague", () => {
  it.each([
    ["mon collègue de la ligne 362 attend sa correspondance avec la 727, est-elle déjà passée ou quelle est sa position actuelle ?", "362", "727"],
    ["Est-ce que la trois cent quatre-vingt-huit est déjà passée pour mon collègue de la trois cent soixante-deux ?", "362", "388"],
    ["Mon collègue de la trois cent soixante-deux atteint la sept cent vingt-sept", "362", "727"],
    ["Le 727 attend la 362, elle est où ?", "727", "362"],
    ["J'ai un collègue qui attend le 65", null, "65"],
    ["Un collègue de la 465 attend", "465", null],
    ["mon collègue attend sa correspondance", null, null],
  ])("%s", (said, drives, awaits) => expect(readColleague(said)).toEqual({ drives, awaits }));

  it.each(["où est le bus 362", "je suis sur la 64 et j'attends la 362", "elle est déjà passée la 65", "mon collègue est malade", "combien de pauses sur le service 201"])("is not: %s", (said) => expect(readColleague(said)).toBeNull());
});

describe("a colleague's connection", () => {
  const l362 = pack("362");
  const l727 = pack("727");
  const [place] = meetingPlaces(l362, l727, DAY, NOW);
  if (!place) throw new Error("no meeting place");
  const [pass] = place.expected;
  if (!pass) throw new Error("no bus expected");

  it("is found at the place the sheets give, both ways round", () => {
    expect(place.name).toBe("Louveigné, Tilleul");
    expect(meetingPlaces(l727, l362, DAY, NOW)[0]?.name).toBe("Louveigné, Tilleul");
  });

  it("never says gone by without a bus seen past the stop", () => {
    for (const feeds of [null, feedOf([])]) {
      const said = meetingAnswer(l727, place, moment(feeds));
      expect(said).toContain("je ne peux pas dire si elle est passée");
      expect(said).not.toContain("déjà passée");
    }
  });

  it("tells a bus still on its way, and one that drove on", () => {
    const at = (stop: number, trip = pass.trip): LiveVehicle => {
      const s = trip.times[stop]?.stop;
      if (!s) throw new Error("no stop");
      return { line: "727", route: "gr_tec_L0727_23616", trip: trip.id.replace(/[^A-Za-z0-9]/g, "_"), lat: s.lat, lon: s.lon, recordedAt: new Date(NOW_MS - 10_000).toISOString() };
    };
    expect(meetingAnswer(l727, place, moment(feedOf([at(pass.at - 8)])))).toMatch(/n'est pas encore passée : elle arrive dans (une|\d+) minutes?\. Elle est près de /);
    expect(meetingAnswer(l727, place, moment(feedOf([at(pass.at)])))).toMatch(/est à l'arrêt en ce moment|est arrivée/);

    const through = meetingPlaces(l362, l727, DAY, NOW).flatMap((p) => p.expected.filter((e) => e.trip.times.length - e.at > 8).map((e) => ({ p, e })))[0];
    if (!through) throw new Error("no bus driving on");
    expect(meetingAnswer(l727, through.p, moment(feedOf([at(through.e.at + 6, through.e.trip)])))).toContain("est déjà passée");
    expect(lineAnswer(l727, DAY, moment(feedOf([at(3)])))).toMatch(/^La 727 en ce moment : vers .+, près de /);
  });

  it("covers the other lines of the area, kept out of the day's files", () => {
    expect(index.neighbours?.length).toBeGreaterThan(15);
    for (const l of index.neighbours ?? []) expect(tripsOn(pack(l.short_name), DAY).length + tripsOn(pack(l.short_name), "20270113").length, l.short_name).toBeGreaterThan(0);
    expect(meetingPlaces(pack("265"), pack("142"), DAY, 16.5 * 3600)[0]?.name).toBe("Aywaille, Gare SNCB");
  });
});
