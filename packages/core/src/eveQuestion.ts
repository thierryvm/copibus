/**
 * What the driver asks Ève, in their own words, without any AI: typed or
 * dictated text in, the question it stands for out. Whole sentences are
 * compared, not keywords, so a word misheard by the dictation ("la
 * correspondant") still finds its question. When nothing is close, or two
 * questions are equally close, the answer is null: Ève says she did not
 * understand rather than answer something else (ADR 0019).
 */

export type EveQuestion = "connection" | "stop" | "end" | "departure" | "delay" | "break" | "next-duty" | "roadworks" | "repeat" | "hush";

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
  departure: ["à quelle heure je repars", "je pars à quelle heure", "mon prochain départ", "quelle est ma prochaine course"],
  delay: ["je suis en retard de combien", "j'ai combien de retard", "est-ce que je suis à l'heure"],
  break: ["combien de temps de pause il me reste", "ma pause dure combien", "j'ai le temps pour une pause", "ma prochaine pause", "j'ai le temps pour un café"],
  "next-duty": [
    "je travaille demain",
    "c'est quoi mon service demain",
    "mon prochain service",
    "je commence à quelle heure demain",
    "je reprends quand",
    "quand est-ce que je travaille",
  ],
  roadworks: ["il y a des travaux sur ma ligne", "il y a une déviation"],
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
  const plain = text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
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

/** The question a sentence asks, or null when Ève cannot tell. */
export function questionOf(text: string): EveQuestion | null {
  const asked = grams(text.slice(0, MAX_QUESTION_LENGTH));
  if (asked.size === 0) return null;
  const ranked = KNOWN.map(({ id, phrases }) => ({ id, score: Math.max(...phrases.map((p) => likeness(asked, p))) })).sort((a, b) => b.score - a.score);
  const [best, second] = ranked;
  return best && best.score >= MIN_SCORE && best.score - (second?.score ?? 0) >= MIN_MARGIN ? best.id : null;
}
