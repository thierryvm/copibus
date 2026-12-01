// Phase 0 spike: turn the OCR text of Keolis "Mon planning" screenshots into
// a list of tasks (chantier F).
//
// Usage: node parse.mjs <out.json> <ocr.txt> [<ocr.txt> ...]
//
// The texts must be given in scrolling order (top of the day first). The
// output holds personal data (service, vehicle): write it to a git-ignored
// folder. Only a summary is printed.
//
// Layout of one screenshot, as Tesseract (PSM 11) returns it, one item per
// line:
//
//   18:40                      <- phone status bar, ignored
//   MON PLANNING               <- header
//   999 XX                     <- service code (first screenshot only)
//   05:15 e Villeneuve.Place   <- task start: time, icon noise, place
//   Type / Ligne / COM / T900Z
//   Durée / 00:30
//   Véhicule / 900001          <- optional
//   Numéro de course / 12-3    <- optional
//   Obs : 5/2"                 <- optional, only the first number is kept
//   05:45 } Bourg.Bourg, Grand
//   Place Quai A               <- the place can wrap on a second line
//   Coupure / 7 mn             <- a break instead of a task card
//   ...
//   14:20 O Villeneuve.Dépôt   <- end of service: a time with no card
//
// Screenshots overlap. Entries are merged by start time, field by field.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const TIME_RE = /^(\d{1,2})[:.](\d{2})(?!\d)\s*(.*)$/;
const DURATION_RE = /^(\d{1,2})\s*[:/.]\s*(\d{2})$/;
const BREAK_RE = /^(?:(\d{1,2})\s*h)?\s*(\d{1,2})\s*mn$/i;
const SERVICE_RE = /^(\d{1,4}\s+[A-Z]{1,4}\d{0,2})$/;
const TYPE_RE = /\b(COM|HLP)\b/;
const LINE_RE = /\b(T\d{2,4}[A-Z]?)\b/;
const COURSE_RE = /\b(\d{1,4}-\d{1,5})\b/;
const OBS_RE = /^Obs\s*[:;]?\s*(\d{1,4})/i;

// Labels of the task card. "Obs" and "Coupure" carry their own value.
const LABELS = [
  ["type", /^Type\b/i],
  ["line", /^Ligne\b/i],
  ["duration", /^Dur[ée]e\b/i],
  ["vehicle", /^V[ée]hicule\b/i],
  ["course", /^Num[ée]ro\s+de\s+course\b/i],
  ["break", /^Coupure\b/i],
];

/** Minutes since midnight for "HH:MM". */
export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function fmt(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function labelOf(line) {
  for (const [name, re] of LABELS) if (re.test(line)) return name;
  if (OBS_RE.test(line) || /^Obs\b/i.test(line)) return "obs";
  return null;
}

function letters(s) {
  return (s.match(/\p{L}/gu) ?? []).length;
}

/**
 * Remove the icon noise Tesseract reads between the time and the place
 * ("©", "O0", "QD", "}", "€"...): leading tokens of at most two characters
 * that do not hold a dot (a place is "Town.Stop" or "Town, Stop").
 */
export function cleanPlace(raw) {
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  while (tokens.length && tokens[0].length <= 2 && !tokens[0].includes(".")) tokens.shift();
  let place = tokens.join(" ");
  // "DBépôt", "D'épôt"... -> "Dépôt"
  place = place.replace(/D\W?B?[ée]p[ôo]t/g, "Dépôt");
  return letters(place) >= 3 ? place : null;
}

/**
 * Parse the OCR text of one screenshot.
 * Returns { service, entries } where entries are in screen order.
 * Lines before the first start time belong to an entry of the previous
 * screenshot and are ignored.
 */
export function parseScreen(text) {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Skip the status bar and header: everything up to "MON PLANNING" when
  // it is there (the first screenshot may have no status bar).
  const header = lines.findIndex((l) => /MON\s+PLANNING/i.test(l));
  const body = header >= 0 ? lines.slice(header + 1) : lines;

  let service = null;
  const entries = [];
  let cur = null;
  let expect = null; // value awaited after a label
  let placeOpen = false; // the place may continue on the next line

  // Lines before the first start time are an orphan fragment of an entry
  // from the previous screenshot: they are read into a scratch entry that
  // is thrown away, so that their values ("00:19" after "Durée") are not
  // taken for start times.
  const orphan = {};
  const queue = [...body];
  while (queue.length) {
    const line = queue.shift();
    const label = labelOf(line);
    const target = cur ?? orphan;

    if (label) {
      placeOpen = false;
      if (label === "obs") {
        const m = line.match(OBS_RE);
        if (m) target.obs = Number(m[1]);
        expect = null;
        continue;
      }
      if (label === "break") target.kind = "break";
      expect = label;
      // "Type Ligne", "Coupure 7 mn" or "Durée 00:49" can come on one
      // line: read what follows the label as the next line.
      const rest = line.replace(/^\S+(\s+de\s+course)?/i, "").trim();
      if (rest) queue.unshift(rest);
      continue;
    }

    // A time is a duration right after "Durée", a start time otherwise.
    if (expect === "duration") {
      const d = line.match(DURATION_RE);
      if (d) {
        target.durationMin = Number(d[1]) * 60 + Number(d[2]);
        expect = null;
        continue;
      }
    }
    if (expect === "break") {
      const b = line.match(BREAK_RE);
      if (b) {
        target.durationMin = Number(b[1] ?? 0) * 60 + Number(b[2]);
        expect = null;
        continue;
      }
    }

    const t = line.match(TIME_RE);
    if (t && Number(t[1]) < 30 && startsEntry(t[3], queue[0])) {
      cur = {
        start: fmt(Number(t[1]) * 60 + Number(t[2])),
        place: cleanPlace(t[3]),
        kind: null,
        type: null,
        line: null,
        durationMin: null,
        vehicle: null,
        course: null,
        obs: null,
      };
      entries.push(cur);
      expect = null;
      placeOpen = true;
      continue;
    }

    if (!cur) {
      const s = line.match(SERVICE_RE);
      if (s && !service) service = s[1].replace(/\s+/, " ");
      continue;
    }

    if (expect === "vehicle") {
      const v = line.match(/\b(\d{4,8})\b/);
      if (v) cur.vehicle = v[1];
      expect = null;
      continue;
    }
    if (expect === "course") {
      const c = line.match(COURSE_RE);
      if (c) cur.course = c[1];
      expect = null;
      continue;
    }
    if (readValues(cur, line)) continue;

    if (placeOpen && letters(line) >= 4) {
      const more = cleanPlace(line);
      if (more) cur.place = cur.place ? `${cur.place} ${more}` : more;
      // A place wraps on two lines at most.
      placeOpen = cur.place === more;
      continue;
    }
    // Anything else is noise (footer icons, misread glyphs).
  }

  return { service, entries };
}

/**
 * A time starts an entry only when a place follows it (on the same line or
 * the next one) or when a card opens right after it ("Type", "Coupure").
 * Otherwise it is a stray time: the status bar clock when the header was
 * missed, or a duration whose "Durée" label was cut off by the screenshot.
 */
function startsEntry(rest, next) {
  if (cleanPlace(rest)) return true;
  if (next === undefined) return false;
  const label = labelOf(next);
  if (label) return label === "type" || label === "break";
  return !TIME_RE.test(next) && cleanPlace(next) !== null;
}

// "COM" / "HLP" and the line code "T900Z" can come alone or together.
function readValues(entry, line) {
  let hit = false;
  const ty = line.match(TYPE_RE);
  if (ty) {
    entry.type = ty[1];
    entry.kind = "task";
    hit = true;
  }
  const li = line.match(LINE_RE);
  if (li) {
    entry.line = li[1];
    hit = true;
  }
  return hit;
}

/** Reduce place spellings to a comparison key (OCR drops dots and spaces). */
function placeKey(p) {
  return p.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function vote(values) {
  const counts = new Map();
  for (const v of values) if (v !== null && v !== undefined) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = null;
  let n = 0;
  for (const [v, c] of counts) if (c > n) [best, n] = [v, c];
  return best;
}

const FIELDS = ["kind", "type", "line", "durationMin", "vehicle", "course", "obs"];

/**
 * Merge the screens of one day into a single planning.
 * Returns { service, tasks, checks }.
 */
export function mergeScreens(screens) {
  // The app shows clock times ("00:15") while GTFS counts past midnight
  // ("24:15"). The first entry of the first screenshot is the start of
  // service: any earlier time belongs to the next calendar day.
  const first = screens.find((s) => s.entries.length)?.entries[0];
  const dayStart = first ? toMinutes(first.start) : 0;
  const serviceTime = (hhmm) => {
    const m = toMinutes(hhmm);
    return fmt(m < dayStart ? m + 24 * 60 : m);
  };

  const byStart = new Map();
  for (const s of screens) {
    for (const raw of s.entries) {
      const e = { ...raw, start: serviceTime(raw.start) };
      if (!byStart.has(e.start)) byStart.set(e.start, []);
      byStart.get(e.start).push(e);
    }
  }

  // Most frequent spelling of each place across the day.
  const spellings = new Map();
  for (const list of byStart.values())
    for (const e of list) {
      if (!e.place) continue;
      const k = placeKey(e.place);
      if (!spellings.has(k)) spellings.set(k, []);
      spellings.get(k).push(e.place);
    }
  const canonical = (p) => {
    if (!p) return null;
    const all = spellings.get(placeKey(p));
    // Prefer a spelling with a dot ("Town.Stop"), then the most frequent.
    return vote(all.filter((x) => x.includes("."))) ?? vote(all);
  };

  const starts = [...byStart.keys()].sort((a, b) => toMinutes(a) - toMinutes(b));
  const tasks = starts.map((start) => {
    const list = byStart.get(start);
    // Longest place wins: a cut-off screenshot may lose the wrapped line.
    const place = list.map((e) => e.place).filter(Boolean).sort((a, b) => b.length - a.length)[0] ?? null;
    const t = { start, place: canonical(place) };
    for (const f of FIELDS) t[f] = vote(list.map((e) => e[f]));
    return t;
  });

  // An entry with no card is the end of service when it is the last one.
  if (tasks.length && tasks.at(-1).kind === null) tasks.at(-1).kind = "end";

  // Each start + duration must give the next start. A mismatch points to
  // an OCR error or a missing screenshot.
  const checks = [];
  for (let i = 0; i + 1 < tasks.length; i++) {
    const a = tasks[i];
    const b = tasks[i + 1];
    if (a.durationMin === null) {
      checks.push(`${a.start}: no duration`);
      continue;
    }
    const end = toMinutes(a.start) + a.durationMin;
    if (end !== toMinutes(b.start)) checks.push(`${a.start} + ${a.durationMin} min = ${fmt(end)}, next entry at ${b.start}`);
  }
  for (const t of tasks) if (t.kind === null) checks.push(`${t.start}: no task card and not the last entry`);

  return { service: vote(screens.map((s) => s.service)), tasks, checks };
}

async function main() {
  const [out, ...files] = process.argv.slice(2);
  if (!out || files.length === 0) {
    console.error("usage: node parse.mjs <out.json> <ocr.txt> [<ocr.txt> ...]");
    process.exit(2);
  }
  const screens = [];
  for (const f of files) screens.push(parseScreen(await readFile(f, "utf8")));
  const planning = mergeScreens(screens);
  await writeFile(out, `${JSON.stringify(planning, null, 2)}\n`, "utf8");
  const kinds = {};
  for (const t of planning.tasks) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
  // The checks hold times of the real day: they stay in <out.json>.
  console.log(`${planning.tasks.length} entries ${JSON.stringify(kinds)}, ${planning.checks.length} check(s) failed (details in ${out})`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
