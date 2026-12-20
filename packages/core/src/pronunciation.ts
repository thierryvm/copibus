/**
 * What Ève says, rewritten so a French speech engine reads it the way drivers
 * say it: "LIEGE Gare des Guillemins - Quai C" becomes "Liège, Gare des
 * Guillemins, quai C". Only the voice changes: the screen keeps the official name.
 *
 * Started on Thierry's PC (13/12), completed here. Drivers correct the lists:
 * add a line, keep the left side as written in the TEC data.
 */

import { LEXICON_TOWNS, LEXICON_WORDS } from "./voiceLexicon.ts";

/**
 * Town names in capitals lose their accents in the TEC data, and some are read
 * as acronyms. Keys are the capitalised form found in the data.
 */
const TOWNS: Readonly<Record<string, string>> = {
  LIEGE: "Liège",
  CHENEE: "Chênée",
  LOUVEIGNE: "Louveigné",
  FERRIERES: "Ferrières",
  LINCE: "Lincé",
  FLORZE: "Florzé",
  HARZE: "Harzé",
  FEROT: "Férot",
  DEIGNE: "Deigné",
  "ROUGE-MINIERE": "Rouge-Minière",
  "GOMZE-ANDOUMONT": "Gomzé-Andoumont",
  MY: "Mi",
  SPA: "Spa",
  EVE: "Ève",
};

/** Capitals that are really acronyms: left alone, or spelled out. */
const ACRONYMS: Readonly<Record<string, string>> = {
  SNCB: "S N C B",
  TEC: "Tec",
  GPS: "G P S",
  PFE: "P F E",
  HLP: "haut-le-pied",
  RH: "repos",
  OK: "OK",
  AB: "A B",
  II: "Deux",
};

/** "SAINT ROCH" → "Saint Roch", "ROUGE-MINIERE" → "Rouge-Minière". */
function townCase(word: string): string {
  const known = TOWNS[word] ?? ACRONYMS[word];
  if (known) return known;
  return word.toLowerCase().replace(/(^|[-\s'])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/** The lexicon towns once written normally ("Aywaille", "La Reid"), for sentences that do not use capitals. */
function lexiconTownWords(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [caps, said] of Object.entries(LEXICON_TOWNS)) out[TOWNS[caps] ?? caps.split(" ").map(townCase).join(" ")] = said;
  return out;
}

/**
 * Local pronunciations a speech engine gets wrong. Each entry rewrites a whole
 * word (case-insensitive) into a spelling the engine reads correctly. The
 * lexicon (docs/voix-eve) comes last and wins.
 */
export const PRONUNCIATIONS: Readonly<Record<string, string>> = {
  Deï: "Déi",
  Esneux: "Éneu",
  Tilff: "Tilf",
  Roch: "Rok",
  Eglise: "Église",
  Ecole: "École",
  Etoile: "Étoile",
  Athenee: "Athénée",
  Cimetiere: "Cimetière",
  Pecherie: "Pêcherie",
  ...lexiconTownWords(),
  ...LEXICON_WORDS,
};

const ABBREVIATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bS\.N\.C\.B\.?/gu, "SNCB"],
  [/\bSt-(?=\p{Lu})/gu, "Saint-"],
  [/\bSte-(?=\p{Lu})/gu, "Sainte-"],
  [/\bSt\.?\s(?=\p{Lu})/gu, "Saint "],
  [/\bSte\.?\s(?=\p{Lu})/gu, "Sainte "],
  [/\bPl\.\s/gu, "Place "],
  [/\bAv\.\s/gu, "Avenue "],
  [/\bBd\.?\s/gu, "Boulevard "],
  [/\bRte\.?\s/gu, "Route "],
  [/\bCh\.\s/gu, "Chaussée "],
  [/\b4 Bras\b/gu, "Quatre-Bras"],
];

/** In Walloon place names "xh" is an aspirated h: Xhoris is said "Horis". */
function walloonXh(text: string): string {
  return text.replace(/\bXh/g, "H").replace(/(\p{Ll})xh/gu, "$1h");
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const DICT_CACHE = new WeakMap<object, ReadonlyArray<readonly [RegExp, string]>>();

function applyPronunciations(text: string, dict: Readonly<Record<string, string>>): string {
  let rules = DICT_CACHE.get(dict);
  if (!rules) {
    // Longest first, so "Mater Deï" is said before "Deï" alone gets rewritten.
    rules = Object.entries(dict)
      .sort(([a], [b]) => b.length - a.length)
      .map(([w, said]) => [new RegExp(`(?<![\\p{L}])${escapeRe(w)}(?![\\p{L}])`, "giu"), said] as const);
    DICT_CACHE.set(dict, rules);
  }
  let out = text;
  for (const [re, said] of rules) out = out.replace(re, said);
  return out;
}

// A run of words in capitals: the town at the head of a TEC stop name ("LA REID", "TROU DE BRA").
const CAPS_RUN = /(?<![\p{L}\d])(\p{Lu}[\p{Lu}'-]*(?:\s\p{Lu}[\p{Lu}'-]*)*)(?![\p{L}\d])(\s+(?=\p{L}))?/gu;

/** Rewrites every town in capitals; a pause (comma) goes between the town and the rest of the name. */
function spokenTowns(text: string): string {
  return text.replace(CAPS_RUN, (whole, run: string, space: string | undefined) => {
    const words = run.split(" ");
    // A lone capital ("C" of a platform, "A" of a name) or a known acronym stays as it is.
    if (words.length === 1 && (run.length < 2 || (ACRONYMS[run] !== undefined && TOWNS[run] === undefined))) {
      return ACRONYMS[run] !== undefined ? `${ACRONYMS[run]}${space ?? ""}` : whole;
    }
    if (words.every((w) => w.length < 2)) return whole;
    const spoken = LEXICON_TOWNS[run] ?? TOWNS[run] ?? words.map((w) => LEXICON_TOWNS[w] ?? townCase(w)).join(" ");
    return space ? `${spoken}, ` : spoken;
  });
}

/** How a clock time is said: "6 heures", "6 heures 5", "1 heure 30", "minuit 10". */
function sayClock(hour: number, minute: number): string {
  const h = hour === 0 ? "minuit" : hour === 1 ? "1 heure" : `${hour} heures`;
  return minute === 0 ? h : `${h} ${minute}`;
}

/**
 * Every way a time can be written, said the way a Belgian says it: "06:51",
 * "6h05", "6 h 05", "17h", "06 heures 00" all become "6 heures 51",
 * "6 heures 5", "17 heures"… never "zéro six heures zéro zéro".
 */
function spokenClock(text: string): string {
  return text
    .replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_m, h: string, m: string) => sayClock(Number(h), Number(m)))
    .replace(/\b([01]?\d|2[0-3]) ?(?:h|heures?) ?([0-5]\d)?(?![\p{L}\d])/gu, (_m, h: string, m: string | undefined) => sayClock(Number(h), Number(m ?? 0)));
}

/**
 * Spoken form of anything Ève says: towns in capitals, platforms, abbreviations,
 * Walloon "xh", clock times and the local pronunciation list.
 */
export function spokenText(text: string, dict: Readonly<Record<string, string>> = PRONUNCIATIONS): string {
  let out = text.replace(/\s+/g, " ");
  // Platform suffix: "… - Quai C" → "…, quai C".
  out = out.replace(/\s+-\s+Quai\s+(\w+)/giu, ", quai $1");
  for (const [re, said] of ABBREVIATIONS) out = out.replace(re, said);
  out = spokenTowns(out);
  out = walloonXh(out);
  out = spokenClock(out);
  // A course "64-3" is said "64 3", never "64 moins 3".
  out = out.replace(/\b(\d{1,3})-(\d{1,4})\b/g, "$1 $2");
  return applyPronunciations(out, dict);
}

/** Spoken form of a stop or destination name alone. */
export function spokenPlace(name: string, dict: Readonly<Record<string, string>> = PRONUNCIATIONS): string {
  return spokenText(name.trim(), dict);
}

/** Words the TEC data writes without their accent; the screen shows them right. */
const DISPLAY_ACCENTS: Readonly<Record<string, string>> = {
  Eglise: "Église",
  Ecole: "École",
  Etoile: "Étoile",
  Athenee: "Athénée",
  Cimetiere: "Cimetière",
  Pecherie: "Pêcherie",
};

// The town at the head of a TEC stop name, in capitals: "LIEGE", "LA REID", "GOMZE-ANDOUMONT".
const HEAD_TOWN = /^(\p{Lu}[\p{Lu}'-]+(?:\s\p{Lu}[\p{Lu}'-]*)*)(?![\p{Ll}])(?:\s+(.*))?$/u;

/**
 * How a stop name is shown: "LIEGE Gare des Guillemins - Quai D" becomes
 * "Liège, Gare des Guillemins, quai D", "REMOUCHAMPS Gare" becomes
 * "Remouchamps, Gare". Names already written normally are left as they are.
 */
export function displayStopName(name: string): string {
  let out = name.replace(/\s+/g, " ").trim();
  const m = HEAD_TOWN.exec(out);
  const head = m?.[1];
  if (head && head !== "SNCB" && ACRONYMS[head] === undefined) {
    const town = TOWNS[head] ?? head.split(" ").map(townCase).join(" ");
    out = m[2] ? `${town}, ${m[2]}` : town;
  }
  out = out.replace(/\s+-\s+Quai\s+(\w+)/giu, ", quai $1");
  return out.replace(/(?<![\p{L}])(Eglise|Ecole|Etoile|Athenee|Cimetiere|Pecherie)(?![\p{L}])/gu, (w) => DISPLAY_ACCENTS[w] ?? w);
}
