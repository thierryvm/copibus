/**
 * The driver's own week, as "Mon planning" shows it: a service number with its
 * hours, or a day without service (RH, D, MALRH…). It is personal and dated,
 * so it never ships with the app (REVIEW.md rule 4): it reaches the phone
 * through a link whose data sits in the URL fragment, which browsers never
 * send to the server, and stays in this phone's storage.
 *
 * Link: /#/week?planning=20261213.201.0824.2020,20261214.RH,…
 *
 * A day's service then counts as the driver's choice; Copibus still picks the
 * version itself and says when it is missing. The planning hours are shown
 * only while no version gives the real ones.
 */
import { isoWeekdayOfYmd } from "@copibus/core";
import { readStorage, saveDayService, writeStorage } from "./data.ts";

export const PLAN_KEY_PREFIX = "copibus.plan.";

export type PlanDay =
  | { readonly service: string; readonly start: string | null; readonly end: string | null }
  | { readonly off: string };

const DAY = /^(\d{8})\.(?:(\d{1,4})(?:\.(\d{4})\.(\d{4}))?|([A-Z]{1,8}))$/;

function hhmm(raw: string | undefined): string | null {
  if (!raw) return null;
  const h = Number(raw.slice(0, 2));
  const m = Number(raw.slice(2));
  return h < 30 && m < 60 ? `${raw.slice(0, 2)}:${raw.slice(2)}` : null;
}

/** Reads "20261213.201.0824.2020,20261214.RH"; unreadable days are left out, never guessed. */
export function parsePlanning(text: string): Map<string, PlanDay> {
  const days = new Map<string, PlanDay>();
  for (const part of text.split(",").slice(0, 62)) {
    const m = DAY.exec(part.trim());
    if (!m?.[1]) continue;
    const ymd = m[1];
    try {
      isoWeekdayOfYmd(ymd);
    } catch {
      continue;
    }
    if (m[2]) days.set(ymd, { service: m[2], start: hhmm(m[3]), end: hhmm(m[4]) });
    else if (m[5]) days.set(ymd, { off: m[5] });
  }
  return days;
}

export function readPlanDay(ymd: string): PlanDay | null {
  const raw = readStorage(PLAN_KEY_PREFIX + ymd);
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    const v = value as Record<string, unknown>;
    if (typeof v.off === "string") return { off: v.off };
    if (typeof v.service === "string" && /^\d{1,4}$/.test(v.service)) {
      return { service: v.service, start: typeof v.start === "string" ? v.start : null, end: typeof v.end === "string" ? v.end : null };
    }
    return null;
  } catch {
    return null;
  }
}

/** A week's link is about 200 characters; anything far longer is not a planning. */
export const MAX_LINK_LENGTH = 2000;

/** Only days around today are taken: a link cannot rewrite the driver's past or far future. */
export function withinWindow(ymd: string, today: string, pastDays = 7, futureDays = 62): boolean {
  const t = Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6, 8));
  const d = Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8));
  const diff = Math.round((d - t) / 86_400_000);
  return diff >= -pastDays && diff <= futureDays;
}

/** Saves each day of the planning as that day's service (or no service). Returns how many days were saved. */
export function applyPlanning(days: ReadonlyMap<string, PlanDay>): number {
  let saved = 0;
  for (const [ymd, day] of days) {
    const key = PLAN_KEY_PREFIX + ymd;
    const before = readStorage(key);
    if (!writeStorage(key, JSON.stringify(day))) continue;
    // The day's planning and its chosen service go together: undo the first if the second fails.
    if (saveDayService(ymd, "service" in day ? day.service : null)) saved += 1;
    else writeStorage(key, before);
  }
  return saved;
}

/** "08:24 → 20:20" from the planning, when it names both ends. */
export function planHours(day: PlanDay | null): string | null {
  return day && "service" in day && day.start && day.end ? `${day.start} → ${day.end}` : null;
}

const IMPORTED_KEY = "copibus.plan.imported";
const IMPORTED_LAST_KEY = "copibus.plan.importedLast";

/** The latest day of the last planning link, once: the week screen opens on its week. */
export function takeImportedLast(): string | null {
  try {
    const last = window.sessionStorage.getItem(IMPORTED_LAST_KEY);
    window.sessionStorage.removeItem(IMPORTED_LAST_KEY);
    return last;
  } catch {
    return null;
  }
}

/**
 * Takes a planning out of the address (…#/week?planning=…), saves it and
 * leaves a clean address. Called once before the app renders.
 */
export function importPlanningFromUrl(today: string): void {
  const hash = window.location.hash;
  if (!hash.includes("planning=")) return;
  const { saved, last } = importPlanningText(hash, today);
  try {
    window.sessionStorage.setItem(IMPORTED_KEY, String(saved));
    if (last) window.sessionStorage.setItem(IMPORTED_LAST_KEY, last);
  } catch {
    // Only the confirmation is lost.
  }
  // Keep the link in the address when nothing could be saved, so a reload can try again.
  if (saved > 0) window.history.replaceState(null, "", `${window.location.pathname}#/week`);
}

/** What a pasted or linked planning brought: days read, days saved, and the latest day (to show its week). */
export interface PlanningImport {
  readonly found: number;
  readonly saved: number;
  readonly last: string | null;
}

/**
 * Saves a planning given as the whole link or as its bare list
 * ("20261214.205.0643.2004,20261215.RH"): on an iPhone the home-screen app
 * does not share Safari's storage, so a link opened from a chat never reaches
 * it and the driver pastes it instead. `found` days were read in the window,
 * `saved` of them reached the phone's storage.
 */
export function importPlanningText(input: string, today: string): PlanningImport {
  const at = input.indexOf("planning=");
  const raw = (at < 0 ? input : input.slice(at + "planning=".length).split("&")[0] ?? "").trim();
  if (raw.length > MAX_LINK_LENGTH) return { found: 0, saved: 0, last: null };
  let text: string;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return { found: 0, saved: 0, last: null };
  }
  const days = new Map([...parsePlanning(text)].filter(([ymd]) => withinWindow(ymd, today)));
  const saved = applyPlanning(days);
  const last = saved > 0 ? ([...days.keys()].sort().at(-1) ?? null) : null;
  return { found: days.size, saved, last };
}

/** How many days the last link brought in, once: the week screen says it, then forgets. */
export function takeImportedCount(): number | null {
  try {
    const n = window.sessionStorage.getItem(IMPORTED_KEY);
    window.sessionStorage.removeItem(IMPORTED_KEY);
    return n === null ? null : Number(n);
  } catch {
    return null;
  }
}
