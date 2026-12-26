/**
 * What the driver asks Ève, in their own words, without any AI: typed or
 * dictated text in, the question it stands for out. Whole sentences are
 * compared, not keywords, so a word misheard by the dictation ("la
 * correspondant") still finds its question. When nothing is close, or two
 * questions are equally close, the answer is null: Ève says she did not
 * understand rather than answer something else (ADR 0019).
 */

import { plainText, readAsked } from "./askedWhen.ts";

export type EveQuestion = "connection" | "stop" | "end" | "departure" | "delay" | "break" | "vehicle" | "next-duty" | "roadworks" | "repeat" | "hush";

const PHRASES: Readonly<Record<EveQuestion, readonly string[]>> = {
  connection: [
    "où est ma correspondance",
    "ma correspondance est déjà passée",
    "elle est déjà passée la 65",
    "où est le bus 362",
    "dans combien de minutes arrive la correspondance",
    "j'attends la correspondance",
    "qui attend qui",
  ],
  stop: ["c'est quoi mon prochain arrêt", "prochain arrêt", "quel est le prochain arrêt"],
  end: ["à quelle heure je finis", "quand est-ce que je finis", "ma fin de service", "je termine à quelle heure"],
  departure: ["à quelle heure je repars", "je pars à quelle heure", "mon prochain départ", "mon premier départ", "quelle est ma prochaine course"],
  delay: ["je suis en retard de combien", "j'ai combien de retard", "est-ce que je suis à l'heure"],
  break: ["combien de temps de pause il me reste", "ma pause dure combien", "j'ai le temps pour une pause", "ma prochaine pause", "j'ai le temps pour un café", "combien de pauses j'ai", "mes pauses prévues", "quand sont mes pauses", "ma coupure", "j'ai une coupure"],
  vehicle: ["quel bus j'ai", "c'est quoi mon numéro de bus", "je change de bus", "mon véhicule", "quel véhicule je prends", "la relève"],
  // The day itself ("demain") is read apart, see readQuestion.
  "next-duty": [
    "je travaille",
    "c'est quoi mon service",
    "quel service j'ai",
    "mon prochain service",
    "je commence à quelle heure",
    "je reprends quand",
    "quand est-ce que je travaille",
    "mon horaire",
    "je suis en congé",
    "j'ai quoi",
    "je suis de repos",
  ],
  roadworks: ["il y a des travaux sur ma ligne", "des travaux", "il y a une déviation"],
  repeat: ["répète", "tu peux répéter"],
  hush: ["tais-toi", "silence"],
};

/** Below this likeness the sentence is about something else. */
const MIN_SCORE = 0.34;
/** Two questions closer than this to each other: Ève does not pick one. */
const MIN_MARGIN = 0.05;
/** A question is short; anything longer is not one. */
export const MAX_QUESTION_LENGTH = 200;

/** Groups of three letters, accents and punctuation aside. */
function grams(text: string): Set<string> {
  const plain = plainText(text);
  const set = new Set<string>();
  for (let i = 0; i + 3 <= plain.length; i += 1) set.add(plain.slice(i, i + 3));
  return set;
}

const KNOWN = (Object.entries(PHRASES) as [EveQuestion, readonly string[]][]).map(([id, phrases]) => ({ id, phrases: phrases.map(grams) }));

/** How many questions use each group: "quel" is everywhere and says little. */
const USED_BY = new Map<string, number>();
for (const { phrases } of KNOWN) for (const g of new Set(phrases.flatMap((p) => [...p]))) USED_BY.set(g, (USED_BY.get(g) ?? 0) + 1);

/** A group no question uses still counts: an off-topic sentence is full of them. */
const UNKNOWN_WEIGHT = 0.8;
const weight = (g: string): number => {
  const used = USED_BY.get(g);
  return used === undefined ? UNKNOWN_WEIGHT : Math.log((KNOWN.length + 1) / used);
};
const total = (set: Iterable<string>): number => [...set].reduce((sum, g) => sum + weight(g), 0);

function likeness(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  return (2 * total([...a].filter((g) => b.has(g)))) / (total(a) + total(b));
}

function closest(text: string): EveQuestion | null {
  const asked = grams(text);
  if (asked.size === 0) return null;
  const ranked = KNOWN.map(({ id, phrases }) => ({ id, score: Math.max(...phrases.map((p) => likeness(asked, p))) })).sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  return best && best.score >= MIN_SCORE && best.score - (second?.score ?? 0) >= MIN_MARGIN ? best.id : null;
}

export interface ReadQuestion {
  readonly id: EveQuestion;
  /** The day it is about, "YYYYMMDD"; null when none is named. */
  readonly ymd: string | null;
  /** The service number it names. */
  readonly service: string | null;
  /** All the pauses of the day ("combien de pauses"), not the next one. */
  readonly all: boolean;
}

const ALL_PAUSES = /\bcombien (?:de |d )?(?:pauses?|coupures?)\b|\b(?:mes|les|des|quelles|toutes) (?:\w+ )?(?:pauses|coupures)\b/;

/** What a sentence asks, about which day and which service, or null when Ève cannot tell. */
export function readQuestion(text: string, today: string, services: readonly string[] = []): ReadQuestion | null {
  const { rest, ymd, service, unknownDay } = readAsked(text.slice(0, MAX_QUESTION_LENGTH), today, services);
  if (unknownDay) return null;
  // "… sur mon service": where, not what. Alone, it is the question.
  const what = rest.replace(/(?<=\w) (?:sur|dans|pendant|pour) (?:mon|le|ce) service\b/, "");
  // "Et dimanche ?": the day alone asks what is on it.
  const id = closest(what) ?? ((ymd ?? service) !== null && /^(?:et|c est quoi|quoi)?$/.test(what) ? "next-duty" : null);
  return id && { id, ymd, service, all: id === "break" && ALL_PAUSES.test(what) };
}

/** The question alone, for a sentence whose day does not matter. */
export const questionOf = (text: string): EveQuestion | null => readQuestion(text, "20260101")?.id ?? null;
