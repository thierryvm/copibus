/**
 * Reads the OCR text of Keolis "Mon planning" screenshots into the tasks of
 * one duty day, then into a duty version Copibus can save. Ported from the
 * phase 0 spike (spikes/planning-ocr/parse.mjs, ADR 0011), where it read three
 * real days without an error.
 *
 * Only the driver's own tasks are kept: times, places, task types, internal
 * line codes, durations, vehicles, course numbers and the day mask. Nothing
 * else read on the picture (names, phone numbers) survives the parse.
 *
 * Layout of one screenshot, as Tesseract (PSM 11, sparse text) returns it:
 *
 *   18:40                      <- phone status bar, ignored
 *   MON PLANNING               <- header
 *   999 XX                     <- service code (first screenshot only)
 *   05:15 e Villeneuve.Place   <- task start: time, icon noise, place
 *   Type / Ligne / COM / T900Z
 *   Durée / 00:30
 *   Véhicule / 900001          <- optional
 *   Numéro de course / 12-3    <- optional
 *   Obs : 206|12*45            <- optional: sign code | day mask
 *   05:45 } Bourg.Bourg, Grand
 *   Place Quai A               <- the place can wrap on a second line
 *   Coupure / 7 mn             <- a break instead of a task card
 *   14:20 O Villeneuve.Dépôt   <- end of service: a time with no card
 */
import type { DayCode, DutyEntry, DutyVersion } from "./duty.ts";
import type { IsoWeekday } from "./serviceMask.ts";

export interface ScanEntry {
  /** "HH:MM"; after merging, counted past midnight like GTFS ("24:20"). */
  start: string;
  place: string | null;
  kind: "task" | "break" | "end" | null;
  type: "COM" | "HLP" | null;
  line: string | null;
  durationMin: number | null;
  vehicle: string | null;
  course: string | null;
  /** Sign code read before the "|" of the Obs box. */
  obs: number | null;
  /** Day mask read after the "|", seven positions ("12*45**"), when legible. */
  mask: string | null;
}

export interface ScanScreen {
  service: string | null;
  entries: ScanEntry[];
  /**
   * Values read above the first start time: the end of a card cut by the
   * previous screenshot (its course number, Obs box, break length). Merged
   * into the last entry of the previous screen, never into a guess.
   */
  lead?: ScanEntry;
}

export interface ScanDay {
  /** Service code as printed ("203 NSA"), voted across screenshots. */
  service: string | null;
  tasks: ScanEntry[];
  /** Coherence problems, in French, for the driver to look at before saving. */
  checks: string[];
}

const TIME_RE = /^(\d{1,2})[:.](\d{2})(?!\d)\s*(.*)$/;
const DURATION_RE = /^(\d{1,2})\s*[:/.]\s*(\d{2})$/;
const BREAK_RE = /^(?:(\d{1,2})\s*h)?\s*(\d{1,2})\s*mn$/i;
const SERVICE_RE = /^(\d{1,4}\s+[A-Z]{1,4}[\doO]{0,2})$/;
const TYPE_RE = /\b(COM|HLP)\b/;
const LINE_RE = /\b(T\d{2,4}[A-Z]?)\b/;
const COURSE_RE = /\b(\d{1,4}-\d{1,5})\b/;
const OBS_RE = /^Obs\s*[:;]?\s*(\d{1,4})(?:\s*[|/!\]lI]\s*([1-7*]{3,7}))?/i;

type Label = "type" | "line" | "duration" | "vehicle" | "course" | "break" | "obs";

const LABELS: readonly [Label, RegExp][] = [
  ["type", /^Type\b/i],
  ["line", /^Ligne\b/i],
  ["duration", /^Dur[ée]e\b/i],
  ["vehicle", /^V[ée]hicule\b/i],
  ["course", /^Num[ée]ro\s+de\s+course\b/i],
  ["break", /^Coupure\b/i],
];

/** Minutes since midnight for "HH:MM". */
export function toMinutes(hhmm: string): number {
  const [h = 0, m = 0] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function fmt(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function labelOf(line: string): Label | null {
  for (const [name, re] of LABELS) if (re.test(line)) return name;
  if (/^Obs\b/i.test(line)) return "obs";
  return null;
}

function letters(s: string): number {
  return (s.match(/\p{L}/gu) ?? []).length;
}

/**
 * A legible day mask, padded to seven positions: every character must be
 * "*" or the number of its own position ("12*45" → "12*45**"). Null otherwise:
 * a garbled mask is never guessed.
 */
export function readMask(raw: string): string | null {
  if (raw.length > 7) return null;
  const mask = raw.padEnd(7, "*");
  for (let i = 0; i < 7; i++) {
    const c = mask[i];
    if (c !== "*" && c !== String(i + 1)) return null;
  }
  return mask === "*******" ? null : mask;
}

/**
 * Removes the icon noise Tesseract reads between the time and the place
 * ("©", "O0", "QD", "}"): leading tokens of at most two characters without a
 * dot (a place is "Town.Stop" or "Town, Stop"), except a capitalised word
 * such as "La" in "La Reid".
 */
export function cleanPlace(raw: string): string | null {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  // "La", "Le", "Au"… are words of the place; "QD", "O0", "©" are icon noise.
  while (tokens.length > 0 && (tokens[0]?.length ?? 0) <= 2 && !tokens[0]?.includes(".") && !/^[A-ZÀ-Ý][a-zà-ÿ]$/u.test(tokens[0] ?? "")) tokens.shift();
  const place = tokens.join(" ").replace(/D\W?B?\W?[ée]p[ôo]{1,2}t/g, "Dépôt");
  return letters(place) >= 3 ? place : null;
}

function emptyEntry(start: string, place: string | null): ScanEntry {
  return { start, place, kind: null, type: null, line: null, durationMin: null, vehicle: null, course: null, obs: null, mask: null };
}

/**
 * A time starts an entry only when a place follows it (same line or next) or
 * a card opens right after it. Otherwise it is a stray time: the status bar
 * clock, or a duration whose "Durée" label was cut off.
 */
function startsEntry(rest: string, next: string | undefined): boolean {
  if (cleanPlace(rest)) return true;
  if (next === undefined) return false;
  const label = labelOf(next);
  if (label) return label === "type" || label === "break";
  return !TIME_RE.test(next) && cleanPlace(next) !== null;
}

function readValues(entry: ScanEntry, line: string): boolean {
  let hit = false;
  const ty = TYPE_RE.exec(line);
  if (ty?.[1]) {
    entry.type = ty[1] as "COM" | "HLP";
    entry.kind = "task";
    hit = true;
  }
  const li = LINE_RE.exec(line);
  if (li?.[1]) {
    entry.line = li[1];
    hit = true;
  }
  return hit;
}

/**
 * Parses the OCR text of one screenshot. Lines before the first start time
 * belong to an entry of the previous screenshot: they come back as `lead`.
 */
export function parseScreen(text: string): ScanScreen {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const header = lines.findIndex((l) => /MON\s+PLANNING/i.test(l));
  const body = header >= 0 ? lines.slice(header + 1) : lines;

  let service: string | null = null;
  const entries: ScanEntry[] = [];
  let cur: ScanEntry | null = null;
  let expect: Label | null = null;
  let placeOpen = false;
  // Values of an orphan fragment go here and are thrown away.
  const orphan = emptyEntry("", null);
  const queue = [...body];
  while (queue.length > 0) {
    const line = queue.shift() ?? "";
    const label = labelOf(line);
    const target: ScanEntry = cur ?? orphan;

    if (label) {
      placeOpen = false;
      if (label === "obs") {
        const m = OBS_RE.exec(line);
        if (m?.[1]) target.obs = Number(m[1]);
        if (m?.[2]) target.mask = readMask(m[2]);
        expect = null;
        continue;
      }
      if (label === "break") target.kind = "break";
      expect = label;
      // "Type Ligne", "Coupure 7 mn" or "Durée 00:49" can come on one line.
      const rest = line.replace(/^\S+(\s+de\s+course)?/i, "").trim();
      if (rest) queue.unshift(rest);
      continue;
    }

    if (expect === "duration") {
      const d = DURATION_RE.exec(line);
      if (d) {
        target.durationMin = Number(d[1]) * 60 + Number(d[2]);
        expect = null;
        continue;
      }
    }
    if (expect === "break") {
      const b = BREAK_RE.exec(line);
      if (b) {
        target.durationMin = Number(b[1] ?? 0) * 60 + Number(b[2]);
        expect = null;
        continue;
      }
    }

    const t = TIME_RE.exec(line);
    if (t && Number(t[1]) < 30 && Number(t[2]) < 60 && startsEntry(t[3] ?? "", queue[0])) {
      cur = emptyEntry(fmt(Number(t[1]) * 60 + Number(t[2])), cleanPlace(t[3] ?? ""));
      entries.push(cur);
      expect = null;
      placeOpen = true;
      continue;
    }

    if (!cur) {
      const s = SERVICE_RE.exec(line);
      if (s?.[1] && !service) service = serviceCode(s[1]);
      if (!s && readValues(orphan, line)) continue;
      if (!s && expect === "vehicle") {
        const v = /\b(\d{4,8})\b/.exec(line);
        if (v?.[1]) orphan.vehicle = v[1];
        expect = null;
      } else if (!s && expect === "course") {
        const c = COURSE_RE.exec(line);
        if (c?.[1]) orphan.course = c[1];
        expect = null;
      } else if (!s && expect === null && !orphan.vehicle) {
        // The top of a cut card can start with the vehicle number alone, its label scrolled away.
        const v = /^(\d{6})$/.exec(line);
        if (v?.[1]) orphan.vehicle = v[1];
      }
      continue;
    }

    if (expect === "vehicle") {
      const v = /\b(\d{4,8})\b/.exec(line);
      if (v?.[1]) cur.vehicle = v[1];
      expect = null;
      continue;
    }
    if (expect === "course") {
      const c = COURSE_RE.exec(line);
      if (c?.[1]) cur.course = c[1];
      expect = null;
      continue;
    }
    if (readValues(cur, line)) continue;

    if (placeOpen && letters(line) >= 4) {
      const more = cleanPlace(line);
      if (more) cur.place = cur.place ? `${cur.place} ${more}` : more;
      // A place wraps on two lines at most.
      placeOpen = cur.place === more;
    }
    // Anything else is noise.
  }
  const hasLead = orphan.kind !== null || orphan.type !== null || orphan.line !== null || orphan.durationMin !== null || orphan.vehicle !== null || orphan.course !== null || orphan.obs !== null || orphan.mask !== null;
  return hasLead ? { service, entries, lead: orphan } : { service, entries };
}

/** "202 NVo" → "202 NV0": Tesseract reads the final zero of a variant as a letter o. */
function serviceCode(raw: string): string {
  const [number = "", variant = ""] = raw.trim().split(/\s+/);
  const fixed = variant.replace(/^([A-Z]{2,})[oO]$/, "$10").replace(/^([A-Z]{2,}\d)[oO]$/, "$10");
  return `${number} ${fixed}`;
}

function placeKey(p: string): string {
  return p.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function vote<T>(values: readonly (T | null | undefined)[]): T | null {
  const counts = new Map<T, number>();
  for (const v of values) if (v !== null && v !== undefined) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: T | null = null;
  let n = 0;
  for (const [v, c] of counts)
    if (c > n) {
      best = v;
      n = c;
    }
  return best;
}

/**
 * Merges the screens of one day, given in scrolling order (top of the day
 * first). Each field is voted between the screens that show it. Times before
 * the first entry are past midnight and counted like GTFS ("24:20").
 */
export function mergeScreens(screens: readonly ScanScreen[]): ScanDay {
  const first = screens.find((s) => s.entries.length > 0)?.entries[0];
  const dayStart = first ? toMinutes(first.start) : 0;
  const serviceTime = (hhmm: string) => {
    const m = toMinutes(hhmm);
    return fmt(m < dayStart ? m + 24 * 60 : m);
  };

  const byStart = new Map<string, ScanEntry[]>();
  // Ends of cards cut by the previous screen, keyed by the first start of their own screen.
  const leads: [string, ScanEntry][] = [];
  for (const s of screens) {
    const firstRaw = s.entries[0];
    if (s.lead && firstRaw) leads.push([serviceTime(firstRaw.start), s.lead]);
    for (const raw of s.entries) {
      const e = { ...raw, start: serviceTime(raw.start) };
      const list = byStart.get(e.start) ?? [];
      list.push(e);
      byStart.set(e.start, list);
    }
  }

  const spellings = new Map<string, string[]>();
  for (const list of byStart.values())
    for (const e of list) {
      if (!e.place) continue;
      const k = placeKey(e.place);
      spellings.set(k, [...(spellings.get(k) ?? []), e.place]);
    }
  const canonical = (p: string | null): string | null => {
    if (!p) return null;
    const all = spellings.get(placeKey(p)) ?? [p];
    return vote(all.filter((x) => x.includes("."))) ?? vote(all);
  };

  const starts = [...byStart.keys()].sort((a, b) => toMinutes(a) - toMinutes(b));
  // A cut card belongs to the entry just before the screen that shows its end
  // (screenshots overlap, so not always the last entry of the previous one).
  for (const [before, lead] of leads) {
    const owner = starts.filter((s) => toMinutes(s) < toMinutes(before)).at(-1);
    if (owner) byStart.get(owner)?.push({ ...lead, start: owner, place: null });
  }
  const tasks: ScanEntry[] = starts.map((start) => {
    const list = byStart.get(start) ?? [];
    // Longest place wins: a cut-off screenshot may lose the wrapped line.
    const place = list.map((e) => e.place).filter((p): p is string => p !== null).sort((a, b) => b.length - a.length)[0] ?? null;
    return {
      start,
      place: canonical(place),
      kind: vote(list.map((e) => e.kind)),
      type: vote(list.map((e) => e.type)),
      line: vote(list.map((e) => e.line)),
      durationMin: vote(list.map((e) => e.durationMin)),
      vehicle: vote(list.map((e) => e.vehicle)),
      course: vote(list.map((e) => e.course)),
      obs: vote(list.map((e) => e.obs)),
      mask: vote(list.map((e) => e.mask)),
    };
  });

  // Mon planning prints no place on some break rows: a break stays where the bus stood.
  for (let i = 1; i < tasks.length; i++) {
    const t = tasks[i];
    if (t && t.kind === "break" && !t.place) t.place = tasks[i - 1]?.place ?? null;
  }

  // The end of service is a bare row (time and place, no label). A last row
  // that carries task labels was cut off: it is never taken for the end.
  const last = tasks.at(-1);
  const cutOff = last !== undefined && last.kind === null && (last.type !== null || last.course !== null || last.durationMin !== null || last.line !== null);
  if (last && last.kind === null && !cutOff) last.kind = "end";

  // Each start + duration must give the next start: a mismatch points to an
  // OCR error or a missing screenshot.
  const checks: string[] = [];
  for (let i = 0; i + 1 < tasks.length; i++) {
    const a = tasks[i];
    const b = tasks[i + 1];
    if (!a || !b) continue;
    if (a.durationMin === null) {
      checks.push(`${a.start} : durée illisible`);
      continue;
    }
    const end = toMinutes(a.start) + a.durationMin;
    if (end !== toMinutes(b.start)) checks.push(`${a.start} + ${a.durationMin} min = ${fmt(end)}, mais l'entrée suivante est à ${b.start} (capture manquante ou chiffre mal lu ?)`);
  }
  if (cutOff) checks.push(`${last?.start ?? "?"} : la dernière tâche est coupée, la fin de service manque (capture manquante ?)`);
  for (const t of tasks) if (t.kind === null && !(cutOff && t === last)) checks.push(`${t.start} : ni tâche ni coupure lue`);
  if (first && !/d[ée]p[ôo]t/i.test(tasks[0]?.place ?? "")) {
    checks.push(`La journée commence à ${tasks[0]?.start ?? "?"} hors du dépôt : le haut de la journée manque peut-être.`);
  }
  return { service: vote(screens.map((s) => s.service)), tasks, checks };
}

/** The days of the merged mask: the one most tasks carry. */
export function scanDays(day: ScanDay): IsoWeekday[] | null {
  const mask = vote(day.tasks.map((t) => t.mask));
  if (!mask) return null;
  const days: IsoWeekday[] = [];
  for (let i = 0; i < 7; i++) if (mask[i] !== "*") days.push((i + 1) as IsoWeekday);
  return days;
}

/** The day code a mask suggests; the driver confirms it (a school holiday looks the same). */
export function suggestDayCode(days: readonly IsoWeekday[]): DayCode {
  if (days.length === 1 && days[0] === 3) return "ME";
  if (days.length === 1 && days[0] === 6) return "SA";
  if (days.length === 1 && days[0] === 7) return "DI";
  return "N3";
}

/** "203 NSA" → number "203", variant "NSA". */
export function splitServiceCode(code: string): { number: string; variant: string | null } {
  const [number = code, variant = null] = code.trim().split(/\s+/);
  return { number, variant };
}

/**
 * What the reading could not settle: a missing place, an unknown kind, a
 * course without its number, no end of service. Saving waits until it is
 * empty (the driver scans again), so no placeholder ever reaches the phone.
 */
export function unresolvedTasks(day: ScanDay): string[] {
  const out: string[] = [];
  for (const t of day.tasks) {
    if (!t.place) out.push(`${t.start} : lieu illisible`);
    if (t.kind === null && t.type === null) out.push(`${t.start} : type de tâche illisible`);
    // Taking or ending the service at the depot is a COM task without a course number.
    if (t.type === "COM" && !t.course && !/d[ée]p[ôo]t/i.test(t.place ?? "")) out.push(`${t.start} : numéro de course illisible`);
  }
  if (day.tasks.at(-1)?.kind !== "end") out.push("fin de service non lue");
  return out;
}

/** The scanned day as a duty version; null when the day has no task. */
export function scanToVersion(day: ScanDay, service: string, variant: string | null, days: readonly IsoWeekday[], dayCode: DayCode): DutyVersion | null {
  if (day.tasks.length === 0) return null;
  const entries: DutyEntry[] = day.tasks.map((t) => ({
    start: t.start,
    kind: t.kind === "break" ? "break" : t.kind === "end" ? "end" : t.type === "COM" ? "COM" : t.type === "HLP" ? "HLP" : "other",
    place: t.place ?? "Lieu illisible",
    vehicle: t.vehicle,
    ...(t.line ? { line: t.line } : {}),
    ...(t.course ? { course: t.course } : {}),
  }));
  const mask = Array.from({ length: 7 }, (_, i) => (days.includes((i + 1) as IsoWeekday) ? String(i + 1) : "*")).join("");
  return { id: `${service}-${variant ?? "SCAN"}-${mask}-${dayCode}`, service, days: [...days].sort((a, b) => a - b), dayCode, entries };
}
