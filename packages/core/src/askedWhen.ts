/**
 * What a question to Ève says besides the question itself: the day, the
 * service number, and the politeness around it. Each is read, then taken out,
 * so "demain" in "mes pauses de demain" no longer drowns the word "pauses".
 */
import { digitsFor } from "./spokenNumber.ts";

/** Lower case, no accents, single spaces, numbers in digits. */
export function plainText(text: string): string {
  return digitsFor(
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim(),
  );
}

const POLITE = [
  /\b(?:salut|bonjour|bonsoir|coucou|hello|he|hey|ok|dis(?: moi)?|alors|euh|heu|merci)\b/g,
  /\b(?:eve|yves)\b/g,
  /\bs il (?:te|vous) plait\b/g,
  /\b(?:est ce que )?(?:tu peux|tu pourrais|peux tu|pourrais tu|tu sais|sais tu)(?: me| nous)?(?: dire| donner| rappeler)\b/g,
  /\b(?:je voudrais|j aimerais|je veux)(?: bien)? savoir\b/g,
];

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const LINK = "(?:(?:de|du|le|pour|sur|et|la journee de) )*";
const TAIL = "(?: prochain)?(?: matin| midi| apres midi| soir)?";
const DATE = new RegExp(`\\b${LINK}(?:(?:${WEEKDAYS.join("|")}) )?(\\d{1,2}|1er|premier) (${MONTHS.join("|")})\\b`);
const RELATIVE = new RegExp(`\\b${LINK}(aujourd hui|apres demain|demain)${TAIL}\\b`);
const WEEKDAY = new RegExp(`\\b${LINK}(${WEEKDAYS.join("|")})(?: \\d{1,2})?${TAIL}\\b`);
const PAST = /\b(?:hier|avant hier|dernier|derniere|passe)\b/;

const toDate = (ymd: string): Date => new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(4, 6)) - 1, Number(ymd.slice(6, 8))));
const toYmd = (d: Date): string => d.toISOString().slice(0, 10).replaceAll("-", "");
const after = (today: string, days: number): string => {
  const d = toDate(today);
  d.setUTCDate(d.getUTCDate() + days);
  return toYmd(d);
};

/** The next time this day of the month comes, null when it does not exist (31 février). */
function nextDate(day: number, month: number, today: string): string | null {
  for (const year of [Number(today.slice(0, 4)), Number(today.slice(0, 4)) + 1]) {
    const d = new Date(Date.UTC(year, month, day));
    if (d.getUTCMonth() === month && toYmd(d) >= today) return toYmd(d);
  }
  return null;
}

export interface Asked {
  /** What is left once the day, the service and the politeness are out. */
  readonly rest: string;
  /** "YYYYMMDD", null when no day is named. */
  readonly ymd: string | null;
  readonly service: string | null;
  /** A day gone by, or one that does not exist: Ève has nothing to say about it. */
  readonly unknownDay: boolean;
}

/** `services`: the numbers Copibus knows, to tell "le 201" (a service) from "le 65" (a bus). */
export function readAsked(text: string, today: string, services: readonly string[] = []): Asked {
  let rest = plainText(text);
  for (const p of POLITE) rest = rest.replace(p, " ").replace(/ +/g, " ").trim();
  const take = (pattern: RegExp): RegExpExecArray | null => {
    const m = pattern.exec(rest);
    if (m) rest = rest.replace(m[0], " ").replace(/ +/g, " ").trim();
    return m;
  };

  let ymd: string | null = null;
  let unknownDay = PAST.test(rest) && WEEKDAYS.concat("hier").some((d) => rest.includes(d));
  const date = take(DATE);
  if (date) {
    ymd = nextDate(Number.parseInt(date[1] ?? "", 10) || 1, MONTHS.indexOf(date[2] ?? ""), today);
    unknownDay ||= ymd === null;
  }
  const relative = date ? null : take(RELATIVE);
  if (relative) ymd = after(today, relative[1] === "demain" ? 1 : relative[1] === "apres demain" ? 2 : 0);
  // "demain dimanche": the first one read is the day, the other only repeats it.
  const weekday = take(WEEKDAY);
  if (weekday && ymd === null && !unknownDay) ymd = after(today, (WEEKDAYS.indexOf(weekday[1] ?? "") - toDate(today).getUTCDay() + 7) % 7);

  const named = take(/\b(?:(?:sur|de|du|pour|dans|avec|mon|le|ce) )*service (?:numero )?(\d{3})\b/);
  const bare = named ? null : new RegExp(`\\b(?:(?:sur|pour|dans|avec) )?(?:le|du|au) (${services.join("|") || "(?!)"})\\b`);
  const service = (named ?? (bare && take(bare)))?.[1] ?? null;
  return { rest, ymd, service, unknownDay };
}
