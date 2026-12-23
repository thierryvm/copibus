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
    const cut: VoiceCut = {
      at: now.toISOString(),
      pos: where.pos,
      context: where.context,
      text: entry.text.slice(0, TEXT_MAX),
      engine: entry.engine,
      cause: entry.cause,
      retried: entry.retried ?? false,
      ...(entry.detail !== undefined ? { detail: entry.detail } : {}),
    };
    write([...readVoiceLog(), cut]);
  } catch {
    // Nothing to do: the voice goes on without its journal.
  }
}

export function clearVoiceLog(): void {
  try {
    localStorage.removeItem(VOICE_LOG_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** The journal as a readable JSON text, to send for analysis. */
export function exportVoiceLog(list: readonly VoiceCut[] = readVoiceLog()): string {
  return JSON.stringify({ app: "copibus", kind: "voice-cuts", exportedAt: new Date().toISOString(), cuts: list }, null, 2);
}

/** One line per cut for the screen. */
export function describeCut(c: VoiceCut): string {
  const t = new Date(c.at);
  const hh = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
  return `${hh} · ${c.cause}${c.detail ? ` (${c.detail})` : ""} · ${c.engine} · « ${c.text} »`;
}
