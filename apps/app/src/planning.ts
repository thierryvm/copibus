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
import { isoWeekdayOfYmd, type WeekScreenDay } from "@copibus/core";
import { readStorage, saveDayService, writeStorage } from "./data.ts";

export const PLAN_KEY_PREFIX = "copibus.plan.";
/** Earlier plannings of a day, kept when a newer one replaces them (proof of hours worked). */
export const PLAN_LOG_PREFIX = "copibus.planlog.";
const MAX_LOG = 20;

export type PlanDay =
  | { readonly service: string; readonly start: string | null; readonly end: string | null }
  | { readonly off: string };

const DAY = /^(\d{8})\.(?:(\d{1,4})(?:\.(\d{4})\.(\d{4}))?|([A-Z][A-Z0-9]{0,7}))$/;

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

function sameDay(a: PlanDay, b: PlanDay | null): boolean {
  if (b === null) return false;
  if ("off" in a || "off" in b) return "off" in a && "off" in b && a.off === b.off;
  return a.service === b.service && a.start === b.start && a.end === b.end;
}

/** A replaced planning of a day, with when it was replaced. */
export interface PlanLogEntry {
  readonly replaced: string;
  readonly day: PlanDay;
}

export function readPlanLog(ymd: string): PlanLogEntry[] {
  const raw = readStorage(PLAN_LOG_PREFIX + ymd);
  if (raw === null) return [];
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? (value as PlanLogEntry[]).filter((e) => typeof e?.replaced === "string" && typeof e.day === "object" && e.day !== null) : [];
  } catch {
    return [];
  }
}

/**
 * Saves each day of the planning as that day's service (or no service). Returns how many days were saved.
 * A day never loses its earlier planning: when a different one replaces it, the old one goes to the day's log.
 */
export function applyPlanning(days: ReadonlyMap<string, PlanDay>, now: Date = new Date()): number {
  let saved = 0;
  for (const [ymd, day] of days) {
    const key = PLAN_KEY_PREFIX + ymd;
    const before = readStorage(key);
    const previous = readPlanDay(ymd);
    if (previous !== null && !sameDay(day, previous)) {
      const log = [...readPlanLog(ymd), { replaced: now.toISOString(), day: previous }].slice(-MAX_LOG);
      if (!writeStorage(PLAN_LOG_PREFIX + ymd, JSON.stringify(log))) continue;
    }
    if (!writeStorage(key, JSON.stringify({ ...day, received: before !== null && previous !== null && sameDay(day, previous) ? receivedOf(before) ?? now.toISOString() : now.toISOString() }))) continue;
    // The day's planning and its chosen service go together: undo the first if the second fails.
    if (saveDayService(ymd, "service" in day ? day.service : null)) saved += 1;
    else writeStorage(key, before);
  }
  return saved;
}

function receivedOf(raw: string): string | null {
  try {
    const v: unknown = JSON.parse(raw);
    return typeof v === "object" && v !== null && typeof (v as { received?: unknown }).received === "string" ? (v as { received: string }).received : null;
  } catch {
    return null;
  }
}

function minutesOf(clock: string | null): number | null {
  if (!clock) return null;
  const [h, m] = clock.split(":");
  return Number(h) * 60 + Number(m);
}

function csvCell(value: string): string {
  return /[;"\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function csvRow(ymd: string, day: PlanDay, received: string, state: string, hours: readonly string[] = ["", "", ""]): string {
  const date = `${ymd.slice(6, 8)}/${ymd.slice(4, 6)}/${ymd.slice(0, 4)}`;
  if ("off" in day) return [date, day.off, "", "", "", received, state, "", "", ""].map(csvCell).join(";");
  const a = minutesOf(day.start);
  let b = minutesOf(day.end);
  if (a !== null && b !== null && b < a) b += 24 * 60;
  const span = a !== null && b !== null ? `${String(Math.floor((b - a) / 60)).padStart(2, "0")}:${String((b - a) % 60).padStart(2, "0")}` : "";
  return [date, day.service, day.start ?? "", day.end ?? "", span, received, state, ...hours].map(csvCell).join(";");
}

/** A day's TTE, TD and where they come from, for the history file. */
export interface CsvHours {
  readonly work: string;
  readonly duty: string;
  readonly source: string;
}

/** Every planning day kept on this phone, oldest first, as a spreadsheet file (semicolons, for Excel in French). */
export function planningHistoryCsv(keys: readonly string[], hoursOf: (ymd: string) => CsvHours | null = () => null): { csv: string; days: number } {
  const ymds = keys
    .filter((k) => k.startsWith(PLAN_KEY_PREFIX) && /^\d{8}$/.test(k.slice(PLAN_KEY_PREFIX.length)))
    .map((k) => k.slice(PLAN_KEY_PREFIX.length))
    .sort();
  const rows = ["Date;Service;Début;Fin;Amplitude;Reçu le;État;TTE;TD;Source des heures"];
  for (const ymd of ymds) {
    for (const old of readPlanLog(ymd)) rows.push(csvRow(ymd, old.day, "", `remplacé le ${old.replaced.slice(0, 10)}`));
    const day = readPlanDay(ymd);
    const raw = readStorage(PLAN_KEY_PREFIX + ymd);
    const h = day && "service" in day ? hoursOf(ymd) : null;
    if (day) rows.push(csvRow(ymd, day, (raw && receivedOf(raw)?.slice(0, 10)) ?? "", "actuel", h ? [h.work, h.duty, h.source] : undefined));
  }
  return { csv: "\uFEFF" + rows.join("\r\n") + "\r\n", days: ymds.length };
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

/** Opens the week screen, once, on the week of `last` (a planning just saved elsewhere, e.g. from the Scanner). */
export function rememberImportedLast(last: string | null): void {
  if (!last) return;
  try {
    window.sessionStorage.setItem(IMPORTED_LAST_KEY, last);
  } catch {
    // The week screen then opens on the current week.
  }
}

/** Today's calendar date on this phone, as a planning link reads it. */
export function todayForImport(now: Date = new Date()): string {
  return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
}

/**
 * Takes a planning out of the address (…#/week?planning=…), saves it and
 * leaves a clean address. Called before the app renders, and again when a
 * link is opened while the app runs.
 */
export function importPlanningFromUrl(today: string): void {
  const hash = window.location.hash;
  if (!hash.includes("planning=")) return;
  const { saved, last } = importPlanningText(hash, today);
  try {
    window.sessionStorage.setItem(IMPORTED_KEY, String(saved));
  } catch {
    // Only the confirmation is lost.
  }
  rememberImportedLast(last);
  // Keep the link in the address when nothing could be saved, so a reload can try again.
  if (saved > 0) window.history.replaceState(null, "", `${window.location.pathname}#/week`);
}

/** What a pasted or linked planning brought: days read, days saved, and the latest day (to show its week). */
export interface PlanningImport {
  readonly found: number;
  readonly saved: number;
  readonly last: string | null;
}

/** What the driver reads once a planning was saved (from a screenshot, by hand or from a link). */
export function planningSavedText(r: PlanningImport): string {
  return r.saved > 0
    ? `Planning enregistré : ${r.saved} jour${r.saved > 1 ? "s" : ""} sur ce téléphone. La semaine affichée est celle du dernier jour reçu ; les flèches en haut changent de semaine.`
    : r.found > 0
      ? "Le téléphone refuse d'enregistrer (navigation privée ou mémoire pleine ?). Rien n'a été gardé."
      : "Je n'ai trouvé aucun jour, ou ils sont trop loin dans le passé.";
}

/**
 * Saves a planning given as the whole link or as its bare list
 * ("20261214.205.0643.2004,20261215.RH"): on an iPhone the home-screen app
 * does not share Safari's storage, so a link opened from a chat never reaches
 * it and the driver pastes it instead. `found` days were read in the window,
 * `saved` of them reached the phone's storage.
 */
export function importPlanningText(input: string, today: string): PlanningImport {
  if (/[?&]history=1(?:&|$)/.test(input)) return importHistoryText(input, today);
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

const HISTORY_DAY = /^(\d{8})\.(?:(\d{1,4})\.(\d{4})\.(\d{4})(?:\.(\d{4})\.(\d{4}))?|([A-Z][A-Z0-9]{0,7}))$/;

/**
 * A history link (…#/week?planning=…&history=1) puts back past days lost with
 * a phone: the days, and the TTE/TD typed from Mon planning's Synthèse
 * ("20261207.202.0544.1115.0530.0531"). Unlike a normal planning link it may
 * reach back to the start of December 2026, but it only fills gaps: a day
 * that already has a planning, or hours already typed, is never touched.
 */
export function importHistoryText(input: string, today: string): PlanningImport {
  const at = input.indexOf("planning=");
  const raw = (at < 0 ? input : input.slice(at + "planning=".length).split("&")[0] ?? "").trim();
  if (raw.length > MAX_LINK_LENGTH * 2) return { found: 0, saved: 0, last: null };
  let text: string;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return { found: 0, saved: 0, last: null };
  }
  let found = 0;
  let saved = 0;
  let last = "";
  for (const part of text.split(",").slice(0, 62)) {
    const m = HISTORY_DAY.exec(part.trim());
    const ymd = m?.[1];
    if (!m || !ymd || ymd < "20261201" || !withinWindow(ymd, today, 400, 62)) continue;
    try {
      isoWeekdayOfYmd(ymd);
    } catch {
      continue;
    }
    const day: PlanDay = m[2] ? { service: m[2], start: hhmm(m[3]), end: hhmm(m[4]) } : { off: m[7] ?? "" };
    found += 1;
    const existing = readPlanDay(ymd);
    if (existing === null) {
      if (!writeStorage(PLAN_KEY_PREFIX + ymd, JSON.stringify({ ...day, received: new Date().toISOString() }))) continue;
      if (!saveDayService(ymd, "service" in day ? day.service : null)) continue;
    }
    saved += 1;
    if (ymd > last) last = ymd;
    const tte = hhmm(m[5]);
    // Typed hours only join the planning they were typed for.
    if (tte !== null && "service" in day && (existing === null || sameDay(day, existing))) restoreTypedHours(ymd, day, tte, hhmm(m[6]) ?? "", "Mon planning");
  }
  return { found, saved, last: last === "" ? null : last };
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

/**
 * Saves the days read from screenshots of Mon planning (OCR on the phone): the
 * main way in, the link staying for whoever receives one. Same window and same
 * history as a link: a replaced day goes to the log.
 */
export function importPlanningDays(read: readonly WeekScreenDay[], today: string): PlanningImport {
  const days = new Map<string, PlanDay>();
  for (const d of read) {
    if (!withinWindow(d.ymd, today)) continue;
    days.set(d.ymd, "off" in d ? { off: d.off } : { service: d.service, start: d.start, end: d.end });
  }
  const saved = applyPlanning(days);
  const last = saved > 0 ? ([...days.keys()].sort().at(-1) ?? null) : null;
  return { found: days.size, saved, last };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ";") {
      cells.push(cur);
      cur = "";
    } else cur += ch;
  }
  cells.push(cur);
  return cells;
}

const CLOCK = /^\d{2}:\d{2}$/;

/**
 * Hours the driver typed from Mon planning's Synthèse come back with the file
 * (source "Mon planning"); hours read from a service sheet are recomputed by
 * the app and not stored. A day that already has typed hours keeps them.
 */
function restoreTypedHours(ymd: string, day: PlanDay, tte: string, td: string, source: string): void {
  if (!("service" in day) || source !== "Mon planning" || !CLOCK.test(tte) || (td !== "" && !CLOCK.test(td))) return;
  const key = "copibus.hours." + ymd;
  if (readStorage(key) !== null) return;
  writeStorage(key, JSON.stringify({ work: tte, ...(td === "" ? {} : { duty: td }) }));
}

/**
 * Takes back a history file made by planningHistoryCsv on another device (the
 * phone's file opened on the PC): days this device does not know are added,
 * older plannings join the day's log. A day already here is never overwritten;
 * a different "current" planning from the file is kept in the log instead.
 * Returns how many entries were added.
 */
export function restorePlanningHistoryCsv(text: string): number {
  let added = 0;
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).slice(1);
  for (const line of lines.slice(0, 5000)) {
    const [date = "", service = "", start = "", end = "", , received = "", state = "", tte = "", td = "", hoursSource = ""] = parseCsvLine(line.trim());
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(date);
    if (!m || !/^[A-Za-z0-9]{1,8}$/.test(service)) continue;
    const ymd = `${m[3]}${m[2]}${m[1]}`;
    try {
      isoWeekdayOfYmd(ymd);
    } catch {
      continue;
    }
    const day: PlanDay = /^\d+$/.test(service)
      ? { service, start: CLOCK.test(start) ? start : null, end: CLOCK.test(end) ? end : null }
      : { off: service.toUpperCase() };
    const replacedAt = /^remplacé le (\d{4}-\d{2}-\d{2})$/.exec(state)?.[1];
    const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(received) ? received : null;
    const current = readPlanDay(ymd);
    if (state === "actuel" && current === null) {
      if (writeStorage(PLAN_KEY_PREFIX + ymd, JSON.stringify({ ...day, received: receivedAt ? `${receivedAt}T00:00:00.000Z` : new Date().toISOString() }))) {
        if (saveDayService(ymd, "service" in day ? day.service : null)) added += 1;
      }
      restoreTypedHours(ymd, day, tte, td, hoursSource);
      continue;
    }
    if (current !== null && state === "actuel" && sameDay(day, current)) continue;
    const when = replacedAt ?? receivedAt ?? "";
    const log = readPlanLog(ymd);
    if (log.some((e) => e.replaced.slice(0, 10) === when && sameDay(e.day, day))) continue;
    const next = [...log, { replaced: when ? `${when}T00:00:00.000Z` : "", day }].sort((a, b) => a.replaced.localeCompare(b.replaced)).slice(-MAX_LOG);
    if (writeStorage(PLAN_LOG_PREFIX + ymd, JSON.stringify(next))) added += 1;
  }
  return added;
}
