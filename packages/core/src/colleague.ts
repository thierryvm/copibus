/**
 * "My colleague on the 362 is waiting for the 727: has it gone by?" Asked for
 * someone who does not have Copibus, so no sheet names the trip: the timetable
 * tells where the two lines meet around now and which bus is expected there,
 * the live feed tells where that bus is. "Gone by" is only ever said of a bus
 * seen past the stop.
 */
import { plainText } from "./askedWhen.ts";
import { followTrip, MAX_AGE_S, partnerBus, SAME_PLACE_M, tripKey, type FeedHistory } from "./connectionBus.ts";
import { connectionState } from "./connections.ts";
import { count, spoken } from "./eveAnswer.ts";
import { haversine } from "./geo.ts";
import { tripsOn, type LinePackage, type StopTime, type Trip } from "./network.ts";
import { displayStopName } from "./pronunciation.ts";

export interface ColleagueQuestion {
  /** The line the colleague drives, null when not said. */
  readonly drives: string | null;
  /** The line they wait for, null when not said. */
  readonly awaits: string | null;
}

/** The two lines of a question asked for a colleague, or null when it is about something else. */
export function readColleague(text: string): ColleagueQuestion | null {
  const plain = plainText(text).replace(/\bservice (?:numero )?\d+\b/g, " ");
  const numbers = plain.match(/\b\d{2,3}\b/g) ?? [];
  // "atteint", "à temps": what the microphone makes of "attend".
  const waiting = /\b(?:attend|attends|attendre|atteint|a temps|correspondance)\b/;
  const someone = /\b(?:collegue|chauffeur)\b(.*)$/.exec(plain);
  if (!someone) {
    // "Le 727 attend la 362": two buses, neither of them the driver's.
    const [drives, awaits] = numbers;
    return drives !== undefined && awaits !== undefined && waiting.test(plain) && !/\b(?:j|je|ma|mon|moi)\b/.test(plain) ? { drives, awaits } : null;
  }
  if (numbers.length === 0) return waiting.test(plain) ? { drives: null, awaits: null } : null;
  // Theirs is the number right after "mon collègue de la…", unless "attend" stands between.
  const next = /\d{2,3}/.exec(someone[1] ?? "");
  const drives = next && !waiting.test((someone[1] ?? "").slice(0, next.index)) ? next[0] : null;
  return { drives, awaits: numbers.find((n) => n !== drives) ?? null };
}

/** The colleague is at the stop around now, give or take a late bus. */
const THERE_S = 30 * 60;
/** Their connection comes at most this long after now, and this far from their own time. */
const AHEAD_S = 60 * 60;
const GAP_S = 30 * 60;
/** Buses wait for each other at the end of a line more often than along a road they share. */
const TERMINUS_BONUS_S = 15 * 60;

/** A bus of the awaited line at the meeting place. */
interface Pass {
  readonly trip: Trip;
  readonly at: number;
}

/** A place where the two lines meet around now. */
export interface MeetingPlace {
  readonly name: string;
  /** The awaited line's buses there, the likeliest first, one a direction. */
  readonly expected: readonly Pass[];
  /** Every pass of the awaited line there today. */
  readonly passes: readonly Pass[];
}

/** "Liège, Gare des Guillemins", whatever the quay; no dot at the end ("S.N.C.B."), the sentence has its own. */
const placeOf = (name: string): string => displayStopName(name).replace(/, quai \w+$/i, "").replace(/\.$/, "");
const placeName = (s: StopTime): string => placeOf(s.stop.name);
/** The trip ends there: what is left of it, if anything, is another pole of the same place. */
function ends(trip: Trip, at: number): boolean {
  const here = trip.times[at]?.stop;
  return here !== undefined && at > 0 && trip.times.slice(at).every((s) => haversine([here.lat, here.lon], [s.stop.lat, s.stop.lon]) <= SAME_PLACE_M);
}
const from = (name: string): string => (/^[AEIOUYÉÈÊ]/i.test(name) ? `d'${name}` : `de ${name}`);
/** When the bus is at the stop: its arrival at the end of its trip, its departure elsewhere. */
const timeAt = ({ trip, at }: Pass): number => (ends(trip, at) ? trip.times[at]?.arrival : trip.times[at]?.departure) ?? 0;

/** Where line `mine` meets line `other` around `nowSec`, the likeliest place first. */
export function meetingPlaces(mine: LinePackage, other: LinePackage, ymd: string, nowSec: number): MeetingPlace[] {
  const near = new Map<string, ReadonlySet<string>>();
  const nearOf = (s: StopTime): ReadonlySet<string> => {
    let set = near.get(s.stop.id);
    if (!set) near.set(s.stop.id, (set = new Set(other.stops.filter((o) => haversine([s.stop.lat, s.stop.lon], [o.lat, o.lon]) <= SAME_PLACE_M).map((o) => o.id))));
    return set;
  };
  const theirs = tripsOn(other, ymd);
  const places = new Map<string, { score: number; best: Map<string, { pass: Pass; score: number }>; stops: Set<string> }>();
  for (const trip of tripsOn(mine, ymd)) {
    trip.times.forEach((s, i) => {
      if (Math.abs(s.arrival - nowSec) > THERE_S || nearOf(s).size === 0) return;
      const mineEnds = i === 0 || i === trip.times.length - 1;
      for (const t of theirs) {
        t.times.forEach((o, at) => {
          if (!nearOf(s).has(o.stop.id)) return;
          const pass = { trip: t, at };
          const when = timeAt(pass);
          if (when < nowSec - THERE_S || when > nowSec + AHEAD_S || Math.abs(when - s.arrival) > GAP_S) return;
          const bonus = mineEnds || at === 0 || ends(t, at) ? TERMINUS_BONUS_S : 0;
          const score = Math.abs(s.arrival - nowSec) + Math.abs(when - s.arrival) - bonus;
          const name = placeName(s);
          const place = places.get(name) ?? { score: Infinity, best: new Map(), stops: new Set() };
          place.score = Math.min(place.score, score);
          place.stops.add(s.stop.id);
          const way = String(t.direction);
          if (score < (place.best.get(way)?.score ?? Infinity)) place.best.set(way, { pass, score });
          places.set(name, place);
        });
      }
    });
  }
  return [...places]
    .sort((a, b) => a[1].score - b[1].score)
    .map(([name, { best, stops }]) => ({
      name,
      expected: [...best.values()].sort((a, b) => a.score - b.score).map((b) => b.pass),
      passes: theirs.flatMap((trip) => trip.times.flatMap((s, at) => ([...stops].some((id) => near.get(id)?.has(s.stop.id)) ? [{ trip, at }] : []))),
    }));
}

/** The live feed and the clock an answer is given with. */
export interface AnswerMoment {
  /** Null when no live position can be read. */
  readonly feeds: FeedHistory | null;
  readonly nowMs: number;
  readonly nowSec: number;
}

/** A stop named only when the bus is that close to it. */
const BY_STOP_M = 700;

function whereIs(trip: Trip, bus: { readonly lat: number; readonly lon: number }): string | null {
  let best: { name: string; metres: number } | null = null;
  for (const s of trip.times) {
    const metres = haversine([bus.lat, bus.lon], [s.stop.lat, s.stop.lon]);
    if (metres <= BY_STOP_M && (!best || metres < best.metres)) best = { name: placeName(s), metres };
  }
  return best ? `près de ${best.name}` : null;
}

const clock = (sec: number): string => `${Math.floor(sec / 3600)}:${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}`;

/** One bus in a sentence; `blind` when only the timetable speaks ("passed": its time is over). */
function tellPass(pkg: LinePackage, place: MeetingPlace, pass: Pass, m: AnswerMoment): { readonly text: string; readonly blind?: "ahead" | "passed" } {
  const { trip, at } = pass;
  const line = pkg.route.short_name;
  const when = timeAt(pass);
  const first = trip.times[0];
  const who = `La ${line} de ${spoken(when)} ${ends(trip, at) && first ? `qui vient ${from(placeName(first))}` : `vers ${placeOf(trip.headsign)}`}`;
  const followed = m.feeds ? followTrip(pkg, trip, at) : null;
  const bus = m.feeds && followed ? partnerBus(m.feeds, followed, m.nowMs, m.nowSec) : null;
  const state = connectionState({ line, at: clock(when), stop: place.name, time: clock(when) }, m.nowSec, bus);
  const seenAt = bus ? whereIs(trip, bus.vehicle) : null;
  const seen = seenAt ? ` Elle est ${seenAt}.` : "";
  switch (state.kind) {
    case "coming":
      return { text: `${who} n'est pas encore passée : elle arrive dans ${count(state.minutes)}.${seen}` };
    case "here":
      return { text: `${who} est à l'arrêt en ce moment.` };
    case "arrived":
      return { text: `${who} est arrivée.` };
    case "gone": {
      const later = place.passes.filter((p) => p.trip.direction === trip.direction && timeAt(p) > Math.max(when, m.nowSec)).sort((a, b) => timeAt(a) - timeAt(b))[0];
      return { text: `${who} est déjà passée.${seen} ${later ? `La suivante est prévue à ${spoken(timeAt(later))}.` : "C'était la dernière aujourd'hui."}` };
    }
    case "seen":
      return { text: `${who} est en route, mais je ne vois pas si elle est passée.${seen}` };
    case "due":
      return { text: `${who} est prévue dans ${count(state.minutes)}.`, blind: "ahead" };
    case "unsure":
      return { text: `${who} était prévue il y a ${count(state.minutes)}.`, blind: "passed" };
    case "none":
      return { text: `Je n'ai ni l'heure ni la position de la ${line}.` };
  }
}

/** The answer for one meeting place: a sentence for each direction of the awaited line. */
export function meetingAnswer(other: LinePackage, place: MeetingPlace, m: AnswerMoment): string {
  const told = place.expected.slice(0, 2).map((p) => tellPass(other, place, p, m));
  const unseen = (passed: boolean): string => (passed ? "Sans position en direct, je ne peux pas dire si elle est passée." : "Je n'ai pas sa position en direct.");
  // Said once when it goes for both buses, else right after the one it is about.
  const all = told.every((t) => t.blind);
  const sentences = told.map((t) => (t.blind && !all ? `${t.text} ${unseen(t.blind === "passed")}` : t.text));
  return [`À ${place.name}.`, ...sentences, ...(all ? [unseen(told.some((t) => t.blind === "passed"))] : [])].join(" ");
}

/** More buses than this is a list, not an answer. */
const MAX_BUSES = 3;

/** Where the buses of a line are right now, when no meeting place is known. */
export function lineAnswer(pkg: LinePackage, ymd: string, m: AnswerMoment): string {
  const line = pkg.route.short_name;
  if (!m.feeds) return "Je n'ai pas la position des bus en direct pour l'instant.";
  const trips = new Map(tripsOn(pkg, ymd).map((t) => [tripKey(t.id), t]));
  const told = m.feeds.now.vehicles.flatMap((v) => {
    const trip = v.trip === undefined ? undefined : trips.get(tripKey(v.trip));
    const age = (m.nowMs - Date.parse(v.recordedAt)) / 1000;
    if (!trip || !(age <= MAX_AGE_S)) return [];
    return [`vers ${placeOf(trip.headsign)}, ${whereIs(trip, v) ?? "entre deux arrêts"}`];
  });
  if (told.length === 0) return `Aucun bus de la ${line} n'envoie sa position en ce moment.`;
  return `La ${line} en ce moment : ${told.slice(0, MAX_BUSES).join(" ; ")}.${told.length > MAX_BUSES ? ` Et ${told.length - MAX_BUSES} autre${told.length > MAX_BUSES + 1 ? "s" : ""}.` : ""}`;
}
