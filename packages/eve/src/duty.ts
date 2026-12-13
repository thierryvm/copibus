/**
 * Short, spoken-style answers about the driver's duty. Every answer comes from
 * the duty file and the TEC feed through @copibus/core; nothing is guessed.
 * Answers stay brief: they are read aloud to a driver and cost tokens.
 */
import {
  courseFront,
  dayCodeOn,
  dutyServices,
  findCourseTrip,
  formatClock,
  plannedService,
  selectDutyVersion,
  type DutyEntry,
  type DutyVersion,
  type LinePackage,
  type Service,
} from "@copibus/core";
import { addDays, clockSeconds, frenchDay, type LocalNow } from "./clock.ts";

/** TEC region of the Banneux depot (Liège-Verviers). */
const REGION = "L";
/** Until this hour, last night's duty may still be running. */
const NIGHT_END = 3 * 3600;

export interface EveData {
  readonly versions: readonly DutyVersion[];
  readonly services: readonly Service[];
  readonly packages: readonly LinePackage[];
}

type Resolved = { readonly version: DutyVersion } | { readonly message: string };

/** The version of a service that runs on a date, or a sentence saying why there is none. */
export function resolveDuty(data: EveData, ymd: string, service?: string): Resolved {
  const chosen = service?.trim() || plannedService(data.versions, ymd);
  const day = frenchDay(ymd);
  if (!chosen) {
    return {
      message: `Aucun service planifié pour ${day}. Services connus : ${dutyServices(data.versions).join(", ")}. Précise le numéro.`,
    };
  }
  const selection = selectDutyVersion(data.versions, chosen, ymd, dayCodeOn(data.services, ymd, REGION));
  switch (selection.status) {
    case "found":
      return { version: selection.version };
    case "ambiguous":
      return { message: `Plusieurs versions du ${chosen} pour ${day} : vérifie la feuille de service.` };
    case "day-unknown":
      return { message: `Type de jour inconnu pour ${day} (horaire TEC absent ou ambigu) : vérifie la feuille de service.` };
    case "no-version":
      if (selection.reason === "unknown-service") return { message: `Le service ${chosen} n'est pas dans Copibus.` };
      if (selection.reason === "special-day") return { message: `${day} est un jour spécial : version du ${chosen} à photographier.` };
      return { message: `Pas de version du ${chosen} pour ${day} (${selection.dayCode}) : à photographier.` };
  }
}

/** "de Aywaille" → "d'Aywaille". */
function elide(s: string): string {
  return s.replace(/\bde ([AEIOUYÉÈÊaeiouyéèê])/g, "d'$1");
}

function where(place: string): string {
  return place.replace(/^Liège Guillemins/i, "Guillemins");
}

/** One step, one line: "06:05 en ligne 65-8 Remouchamps Gare → Liège Guillemins (arr. 06:52)". */
export function describeEntry(data: EveData, ymd: string, entries: readonly DutyEntry[], i: number): string {
  const e = entries[i];
  if (!e) return "";
  const next = entries[i + 1];
  const prevVehicle = entries.slice(0, i).findLast((x) => x.vehicle)?.vehicle ?? null;
  const parts: string[] = [e.start];
  switch (e.kind) {
    case "COM": {
      parts.push(`en ligne ${e.course ?? e.line ?? ""} depuis ${where(e.place)}`.replace(/\s+/g, " "));
      if (e.course) {
        const m = findCourseTrip(data.packages, e.course, ymd, clockSeconds(e.start));
        if (m.status === "found") {
          const last = m.trip.times.at(-1);
          parts.push(`→ ${m.trip.headsign}${last ? ` (arr. ${formatClock(last.arrival)})` : ""}`);
          const dep = m.trip.times[0]?.departure;
          if (!m.departsAtStart && dep !== undefined) parts.push(`[horaire TEC : départ ${formatClock(dep)}]`);
        }
      }
      break;
    }
    case "HLP":
      parts.push(`à vide de ${where(e.place)}${next ? ` vers ${where(next.place)}` : ""}`);
      break;
    case "break":
      parts.push(`coupure à ${where(e.place)}`);
      break;
    case "end":
      parts.push(`fin de service à ${where(e.place)}`);
      break;
    case "other":
      parts.push(`${e.note ?? "étape"} à ${where(e.place)}`);
      break;
  }
  if (e.vehicle && e.vehicle !== prevVehicle && e.kind !== "end") {
    parts.push(prevVehicle ? `CHANGEMENT de bus : ${e.vehicle} (carte verte)` : `bus ${e.vehicle}`);
  }
  const front = e.kind === "COM" ? courseFront(e) : null;
  if (front) parts.push(`(${front})`);
  if (e.note && e.kind !== "other" && !(e.kind === "break" && /^coupure$/i.test(e.note))) parts.push(`(${e.note})`);
  return elide(parts.join(" "));
}

function bounds(v: DutyVersion): string {
  const first = v.entries[0]?.start ?? "?";
  const last = v.entries.at(-1)?.start ?? "?";
  return `${first}–${last}`;
}

/** The whole duty, one line per step. */
export function dutySummary(data: EveData, ymd: string, service?: string): string {
  const r = resolveDuty(data, ymd, service);
  if ("message" in r) return r.message;
  const v = r.version;
  const lines = v.entries.map((_, i) => describeEntry(data, ymd, v.entries, i));
  return [`Service ${v.service}, ${frenchDay(ymd)}, ${bounds(v)}.`, ...lines].join("\n");
}

function minutesUntil(from: number, to: number): string {
  const min = Math.round((to - from) / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")}`;
}

/** What the driver is doing now and what comes next, in two lines at most. */
export function nextStep(data: EveData, now: LocalNow, service?: string): string {
  // Just after midnight, yesterday's duty may still be running.
  if (now.seconds < NIGHT_END) {
    const y = resolveDuty(data, addDays(now.ymd, -1), service);
    if ("version" in y) {
      const late = stepAt(data, addDays(now.ymd, -1), y.version, now.seconds + 86400);
      if (late) return late;
    }
  }
  const today = resolveDuty(data, now.ymd, service);
  if ("version" in today) {
    const answer = stepAt(data, now.ymd, today.version, now.seconds);
    if (answer) return answer;
  }
  // Nothing left today: the next planned duty within a week.
  for (let d = 1; d <= 7; d++) {
    const ymd = addDays(now.ymd, d);
    const planned = plannedService(data.versions, ymd) ?? (service?.trim() || null);
    if (!planned) continue;
    const r = resolveDuty(data, ymd, planned);
    if ("version" in r) {
      const first = r.version.entries[0];
      return `Plus rien aujourd'hui. Prochain : service ${r.version.service} ${frenchDay(ymd)}, prise ${first?.start ?? "?"} à ${where(first?.place ?? "?")}.`;
    }
  }
  return "message" in today ? today.message : "Plus rien aujourd'hui, et aucun service planifié cette semaine.";
}

function stepAt(data: EveData, ymd: string, v: DutyVersion, seconds: number): string | null {
  const entries = v.entries;
  const nextIndex = entries.findIndex((e) => clockSeconds(e.start) > seconds);
  if (nextIndex === -1) return null; // duty over
  const nextLine = describeEntry(data, ymd, entries, nextIndex);
  const wait = minutesUntil(seconds, clockSeconds(entries[nextIndex]?.start ?? "0:0"));
  if (nextIndex === 0) return `Service ${v.service} : prise dans ${wait}. ${nextLine}`;
  const current = describeEntry(data, ymd, entries, nextIndex - 1);
  return `Service ${v.service}. En cours : ${current}\nEnsuite dans ${wait} : ${nextLine}`;
}
