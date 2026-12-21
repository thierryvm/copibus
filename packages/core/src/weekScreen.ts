/**
 * Reads the week list of the Keolis "Mon planning" app from the text of a
 * screenshot (OCR on the phone): "dimanche 13 décembre · 201 · 08:24 -- 20:20",
 * "lundi 14 décembre · RH". The two columns of the screen may come out of the
 * OCR in any order, so each day is the stretch of text between two weekday
 * names, and a day is kept only when its weekday matches its date.
 */
import { isoWeekdayOfYmd } from "./serviceMask.ts";

export type WeekScreenDay =
  | { readonly ymd: string; readonly service: string; readonly start: string | null; readonly end: string | null }
  | { readonly ymd: string; readonly off: string };

const WEEKDAYS = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"] as const;
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"] as const;

function plain(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

/** The year that puts day/month closest to today (a December screen read in January is still last year's). */
function nearestYmd(day: number, month: number, today: string): string | null {
  const y = Number(today.slice(0, 4));
  const t = Date.UTC(y, Number(today.slice(4, 6)) - 1, Number(today.slice(6, 8)));
  let best: string | null = null;
  let bestGap = Infinity;
  for (const year of [y - 1, y, y + 1]) {
    const d = new Date(Date.UTC(year, month, day));
    if (d.getUTCMonth() !== month || d.getUTCDate() !== day) continue;
    const gap = Math.abs(d.getTime() - t);
    if (gap < bestGap) {
      bestGap = gap;
      best = `${year}${String(month + 1).padStart(2, "0")}${String(day).padStart(2, "0")}`;
    }
  }
  return best;
}

const TIME = /(?<!\d)([01]?\d|2[0-3])\s?[:.h]\s?([0-5]\d)(?!\d)/g;

/** Every day the screenshots show, the latest reading of a date winning. */
export function parseWeekScreens(texts: readonly string[], today: string): WeekScreenDay[] {
  const days = new Map<string, WeekScreenDay>();
  for (const text of texts) {
    const words = text.split(/\s+/).filter((w) => w !== "");
    const anchors: { at: number; weekday: number }[] = [];
    words.forEach((w, i) => {
      const k = WEEKDAYS.indexOf(plain(w).replace(/[^a-z]/g, "") as (typeof WEEKDAYS)[number]);
      if (k >= 0) anchors.push({ at: i, weekday: k + 1 });
    });
    anchors.forEach((a, n) => {
      const seg = words.slice(a.at + 1, anchors[n + 1]?.at ?? words.length);
      const dayIdx = seg.findIndex((w) => /^\d{1,2}$/.test(w));
      const monthIdx = seg.findIndex((w) => MONTHS.includes(plain(w).replace(/[^a-z]/g, "") as (typeof MONTHS)[number]));
      if (dayIdx < 0 || monthIdx < 0 || dayIdx > 2) return;
      const month = MONTHS.indexOf(plain(seg[monthIdx] ?? "").replace(/[^a-z]/g, "") as (typeof MONTHS)[number]);
      const ymd = nearestYmd(Number(seg[dayIdx]), month, today);
      if (!ymd || isoWeekdayOfYmd(ymd) !== a.weekday) return;
      const rest = seg.filter((_, i) => i !== dayIdx && i !== monthIdx).join(" ");
      const times = [...rest.matchAll(TIME)].map((m) => `${m[1]?.padStart(2, "0")}:${m[2]}`);
      const noTimes = rest.replace(TIME, " ");
      const service = /(?<![\d:])(\d{3,4})(?![\d:])/.exec(noTimes)?.[1];
      if (service) {
        days.set(ymd, { ymd, service, start: times[0] ?? null, end: times[1] ?? null });
        return;
      }
      const off = offCode(noTimes);
      if (off) days.set(ymd, { ymd, off });
    });
  }
  return [...days.values()].sort((x, y) => x.ymd.localeCompare(y.ymd));
}

/**
 * The code of a day without service in the text of its card: RH, MALRH or
 * JF38 (a public holiday off, with its number). The OCR may lowercase it, put
 * a bar for the J or split the number off ("Jf 38", "|F38"): those are read as
 * JF + number. Nothing else is guessed.
 */
export function offCode(text: string): string | undefined {
  const words = text.split(/\s+/).filter((w) => w !== "");
  const joined = /^[|JjIil1]\s*[Ff]\s*(\d{1,3})\b/.exec(words.slice(0, 3).join(" "));
  if (joined?.[1]) return `JF${joined[1]}`;
  return words.map((w) => w.replace(/[^A-Za-z0-9]/g, "")).find((w) => /^[A-Z][A-Z0-9]{0,7}$/.test(w));
}
