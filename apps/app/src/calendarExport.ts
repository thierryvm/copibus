/**
 * The driver's planning as a calendar file (.ics), made on the phone from the
 * days it keeps: nothing goes online. Opened on an iPhone it adds the services
 * to the Calendar app, whose own Home Screen widget then shows the next one.
 *
 * Only what the planning says goes in: the service number and the planning
 * hours. A day without hours becomes an all-day event; no hour is guessed.
 * Days without service (RH, D…) are left out so the calendar stays readable.
 */
import { PLAN_KEY_PREFIX, readPlanDay } from "./planning.ts";

const TZ = "Europe/Brussels";
const APP_URL = "https://copibus.vercel.app/#/week";

/** Brussels rules since 1996: CEST from the last Sunday of March, CET from the last Sunday of October. */
const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  `TZID:${TZ}`,
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

function escapeText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** RFC 5545 folds lines longer than 75 octets; a continuation starts with a space. */
export function foldLine(line: string): string {
  const bytes = new TextEncoder();
  if (bytes.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  let size = 0;
  for (const ch of line) {
    const n = bytes.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (size + n > limit) {
      parts.push(cur);
      cur = "";
      size = 0;
    }
    cur += ch;
    size += n;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

function addDays(ymd: string, days: number): string {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + days));
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
}

/** "05:48" on a day, or "25:10" (past midnight, as plannings write it), to a local date-time. */
function localStamp(ymd: string, clock: string): string {
  const [h = 0, m = 0] = clock.split(":").map(Number);
  return `${addDays(ymd, Math.floor(h / 24))}T${String(h % 24).padStart(2, "0")}${String(m).padStart(2, "0")}00`;
}

function minutes(clock: string): number {
  const [h = 0, m = 0] = clock.split(":").map(Number);
  return h * 60 + m;
}

function utcStamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/**
 * Every planned service from `fromYmd` on, as an .ics file. `events` counts the
 * services written; 0 means there is nothing to add yet.
 */
export function planningIcs(keys: readonly string[], fromYmd: string, now: Date = new Date()): { ics: string; events: number } {
  const ymds = keys
    .filter((k) => k.startsWith(PLAN_KEY_PREFIX) && /^\d{8}$/.test(k.slice(PLAN_KEY_PREFIX.length)))
    .map((k) => k.slice(PLAN_KEY_PREFIX.length))
    .filter((ymd) => ymd >= fromYmd)
    .sort();
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Copibus//Planning//FR", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Copibus", `X-WR-TIMEZONE:${TZ}`, ...VTIMEZONE];
  let events = 0;
  for (const ymd of ymds) {
    const day = readPlanDay(ymd);
    if (!day || !("service" in day)) continue;
    const hours = day.start && day.end ? `prise ${day.start}, fin ${day.end}` : "heures inconnues";
    lines.push(
      "BEGIN:VEVENT",
      // One UID per day: importing a newer planning replaces the day instead of adding a second one.
      `UID:copibus-${ymd}@copibus.vercel.app`,
      `DTSTAMP:${utcStamp(now)}`,
      `SUMMARY:${escapeText(`Service ${day.service}`)}`,
    );
    if (day.start && day.end) {
      const endDay = minutes(day.end) < minutes(day.start) ? addDays(ymd, 1) : ymd;
      lines.push(`DTSTART;TZID=${TZ}:${localStamp(ymd, day.start)}`, `DTEND;TZID=${TZ}:${localStamp(endDay, day.end)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ymd}`, `DTEND;VALUE=DATE:${addDays(ymd, 1)}`);
    }
    lines.push(`DESCRIPTION:${escapeText(`Mon planning : ${hours}. Le détail du service est dans Copibus.`)}`, `URL:${APP_URL}`, "TRANSP:OPAQUE", "END:VEVENT");
    events += 1;
  }
  lines.push("END:VCALENDAR");
  return { ics: lines.map(foldLine).join("\r\n") + "\r\n", events };
}
