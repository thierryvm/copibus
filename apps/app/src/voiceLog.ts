/**
 * Local journal of Ève's voice cuts (Thierry, 2026-12-21: about two a day on
 * the road). Every sentence that was interrupted, never finished or replaced
 * by another voice is noted with when, roughly where, which course, the
 * planned text, the engine and the detected cause. It lives only on the
 * phone (localStorage) and is read or exported from Moi; nothing is sent.
 */

export const VOICE_LOG_KEY = "copibus.voice.cuts";
/** Oldest entries are dropped beyond this, so the journal stays small. */
export const VOICE_LOG_MAX = 200;
/** The last lines of the natural voice (a whole service), cut or not: shows whether a line heard broken looked whole to the app. */
export const VOICE_SAID_KEY = "copibus.voice.said";
export const VOICE_SAID_MAX = 300;
/**
 * A line played this much longer or shorter than its clip was not heard as it
 * should. Thierry's iPhone takes 0.3 to 0.5 s more on every line (2026-12-24).
 */
const UNEVEN_MS = 1_000;
/** The text is cut here: stop names only, never a long message. */
const TEXT_MAX = 200;

/** Why a sentence was not heard to the end. */
export type CutCause =
  /** The phone's engine reported an error (detail = the engine's error code). */
  | "engine-error"
  /** Another sentence (alert, tap) cut this one while it played. */
  | "cut-by-app"
  /** The engine claimed to talk but said nothing for a long time: restarted. */
  | "engine-stalled"
  /** The engine ended its sentences without any event. */
  | "events-lost"
  /** The engine was paused by the system (call, Siri, another app) and resumed. */
  | "system-paused"
  /** A sentence ended without ever starting. */
  | "ended-without-start"
  /** A sentence ended far too soon to have been said whole. */
  | "ended-early"
  /** The natural voice had no clip in time (network, phone too slow). */
  | "clip-deadline"
  /** The audio element failed, was paused by the system, or stalled. */
  | "audio-failed"
  /** The clip was reported whole, but took far more or less time than it lasts: a freeze or a skip. */
  | "audio-uneven"
  /** The app was closed or reloaded by the phone in the middle of the line. */
  | "app-closed"
  /** A stop announcement came too late (fast simulation) and was dropped, not said. */
  | "stale-skipped";

export interface VoiceCut {
  /** ISO time of the cut. */
  at: string;
  /** Last known position, rounded to about 100 m, or null. */
  pos: [number, number] | null;
  /** Service and course being driven, e.g. "203 · 12:45 64-18 Sprimont → Guillemins". */
  context: string | null;
  /** What Ève meant to say. */
  text: string;
  /** "phone:<voice name>", "piper" or "azure". */
  engine: string;
  cause: CutCause;
  /** Engine error code or other short precision. */
  detail?: string;
  /** Whether the phone's voice then said the sentence again. */
  retried: boolean;
}

/** One line of the natural voice; `ms` is missing while it plays. */
export interface SaidLine {
  at: string;
  text: string;
  engine: string;
  /** How long it played, and how long its clip lasts, in ms. */
  ms?: number;
  clipMs?: number;
}

interface Where {
  pos: [number, number] | null;
  context: string | null;
}
let where: Where = { pos: null, context: null };

/** Rounds to 3 decimals: about 100 m, enough to tell a place, not a doorstep. */
function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Called by the driving screen on each GPS fix and step change. */
export function setVoiceContext(pos: readonly [number, number] | null, context: string | null): void {
  where = { pos: pos ? [round(pos[0]), round(pos[1])] : where.pos, context };
}

export function readVoiceLog(): VoiceCut[] {
  try {
    const raw = localStorage.getItem(VOICE_LOG_KEY);
    const data: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(data) ? (data as VoiceCut[]) : [];
  } catch {
    return [];
  }
}

function write(list: readonly VoiceCut[]): void {
  try {
    localStorage.setItem(VOICE_LOG_KEY, JSON.stringify(list.slice(-VOICE_LOG_MAX)));
  } catch {
    // Storage blocked or full: the journal is a help, never a requirement.
  }
}

/** Notes one cut. Never throws: it runs inside speech callbacks. */
export function logVoiceCut(entry: { text: string; engine: string; cause: CutCause; detail?: string; retried?: boolean }, now: Date = new Date()): void {
  try {
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const detail = [entry.detail, hidden ? "screen off or other app" : undefined].filter((d) => d !== undefined).join(", ");
    const cut: VoiceCut = {
      at: now.toISOString(),
      pos: where.pos,
      context: where.context,
      text: entry.text.slice(0, TEXT_MAX),
      engine: entry.engine,
      cause: entry.cause,
      retried: entry.retried ?? false,
      ...(detail !== "" ? { detail } : {}),
    };
    write([...readVoiceLog(), cut]);
  } catch {
    // Nothing to do: the voice goes on without its journal.
  }
}

export function readSaid(): SaidLine[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(VOICE_SAID_KEY) ?? "[]");
    return Array.isArray(data) ? (data as SaidLine[]) : [];
  } catch {
    return [];
  }
}

function writeSaid(list: readonly SaidLine[]): void {
  try {
    localStorage.setItem(VOICE_SAID_KEY, JSON.stringify(list.slice(-VOICE_SAID_MAX)));
  } catch {
    // Same as the journal: a help, never a requirement.
  }
}

/** A line of the natural voice starts to be heard. */
export function noteLineStart(text: string, engine: string, now: Date = new Date()): void {
  writeSaid([...readSaid(), { at: now.toISOString(), text: text.slice(0, TEXT_MAX), engine }]);
}

/**
 * The line under way is over. `clipMs` is how long its clip lasts when it was
 * reported whole: a real duration far from it means a freeze or a skip that no
 * event told. Leave it out for a line already noted as cut.
 */
export function noteLineEnd(clipMs?: number, now: Date = new Date()): void {
  const list = readSaid();
  const last = list.at(-1);
  if (!last || last.ms !== undefined) return;
  const ms = now.getTime() - Date.parse(last.at);
  writeSaid([...list.slice(0, -1), { ...last, ms, ...(clipMs !== undefined ? { clipMs: Math.round(clipMs) } : {}) }]);
  if (clipMs !== undefined && Math.abs(ms - clipMs) > UNEVEN_MS) {
    logVoiceCut({ text: last.text, engine: last.engine, cause: "audio-uneven", detail: `${(ms / 1000).toFixed(1)} s for ${(clipMs / 1000).toFixed(1)} s` }, now);
  }
}

/** At launch: a line still under way means the app went away in the middle of it. */
export function noteClosedMidLine(): void {
  const list = readSaid();
  const last = list.at(-1);
  if (!last || last.ms !== undefined) return;
  writeSaid([...list.slice(0, -1), { ...last, ms: 0 }]);
  logVoiceCut({ text: last.text, engine: last.engine, cause: "app-closed" }, new Date(last.at));
}

export function clearVoiceLog(): void {
  try {
    localStorage.removeItem(VOICE_SAID_KEY);
    localStorage.removeItem(VOICE_LOG_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** The journal as a readable JSON text, to send for analysis. */
export function exportVoiceLog(list: readonly VoiceCut[] = readVoiceLog()): string {
  return JSON.stringify({ app: "copibus", kind: "voice-cuts", exportedAt: new Date().toISOString(), cuts: list, said: readSaid() }, null, 2);
}

/** One line per cut for the screen. */
export function describeCut(c: VoiceCut): string {
  const t = new Date(c.at);
  const hh = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  return `${hh} · ${c.cause}${c.detail ? ` (${c.detail})` : ""} · ${c.engine} · « ${c.text} »`;
}
