/**
 * Ève's natural voices, played through one shared audio element:
 * - Charline (Azure, made by /api/tts) for the owner of the Azure quota only,
 *   unlocked on his phone by his voice code;
 * - Piper (Jessica, Siwis), computed on the phone itself, for everyone
 *   else: free and offline once downloaded (piperVoice.ts).
 *
 * Either is only a better voice, never a requirement: when it cannot speak
 * (not downloaded, offline for Charline, any error), the caller's fallback
 * speaks with the phone's own voice, and after a failure the natural voice
 * rests a minute so a dead link costs no delay.
 */
import { boostClip } from "./loudness.ts";
import { readLoudness, readOwnerCode, readVoiceChoice } from "./settings.ts";
import { logVoiceCut, noteLineEnd, noteLineStart, type CutCause } from "./voiceLog.ts";
import { DEFAULT_PIPER, PIPER_VOICES, piperClip, piperLoaded, piperReady, piperVoiceOf, warmPiper, type PiperVoice } from "./piperVoice.ts";

export const CLOUD_PREFIX = "azure:";
export const DEFAULT_CLOUD_VOICE = "fr-BE-CharlineNeural";
export const CLOUD_VOICES: readonly { id: string; label: string }[] = [
  { id: `${CLOUD_PREFIX}fr-BE-CharlineNeural`, label: "Charline (voix belge naturelle, en ligne)" },
  { id: `${CLOUD_PREFIX}fr-BE-GerardNeural`, label: "Gérard (voix belge, en ligne)" },
];
const KNOWN = new Set(CLOUD_VOICES.map((v) => v.id.slice(CLOUD_PREFIX.length)));
/** Header that carries the owner's voice code to /api/tts. */
export const OWNER_HEADER = "x-copibus-voice-code";

/** Same cap as the server: a longer text goes to the phone's voice. */
export const CLOUD_MAX_TEXT = 500;
const FETCH_TIMEOUT_MS = 5_000;
const REST_AFTER_FAILURE_MS = 60_000;
/**
 * A natural clip not ready by then goes to the phone's voice: a late
 * announcement is worse than a plainer voice (a slow phone running Piper).
 */
export const CLIP_DEADLINE_MS = 6_000;
/** Margin past a clip's length before a silent audio element counts as stuck. */
const STUCK_MARGIN_MS = 4_000;
/** How close to its end a stalled clip counts as heard, in seconds. */
const END_SLACK_S = 0.3;
/** Longest wait when the element never even reports a length. */
const STUCK_MAX_MS = 30_000;
/** A started clip whose position has not moved for this long is stalled (iPhone): no need to wait for its end. */
const NO_PROGRESS_MS = 2_000;
/** Less patience once it was picked up again: a clip that freezes twice goes to the phone's voice. */
const NO_PROGRESS_AGAIN_MS = 1_000;
const PROGRESS_CHECK_MS = 500;
/** How many times a clip cut short is picked up again before the phone's voice takes it. */
const MAX_RESUMES = 2;
/** Left to iOS to give the sound back before playing on. */
const RESUME_DELAY_MS = 250;
/** Taken back on resuming, in seconds, so the syllable that was cut is whole. */
const RESUME_REWIND_S = 0.25;
const CACHE_SIZE = 30;

/** The natural voice that will speak: Azure (owner only) or Piper (downloaded), or none. */
export type NaturalVoice = { kind: "azure"; voice: string; label: string } | { kind: "piper"; voice: PiperVoice; label: string };

const azure = (name: string): NaturalVoice | null => {
  const v = CLOUD_VOICES.find((c) => c.id === `${CLOUD_PREFIX}${name}`);
  return v && KNOWN.has(name) ? { kind: "azure", voice: name, label: v.label } : null;
};
const piper = (v: PiperVoice): NaturalVoice => ({ kind: "piper", voice: v, label: v.label });

/** The best Piper voice this phone holds: the default one first, then any other. */
function readyPiper(): NaturalVoice | null {
  const v = [DEFAULT_PIPER, ...PIPER_VOICES].find((p) => piperReady(p));
  return v ? piper(v) : null;
}

/**
 * The natural voice a saved choice means. Automatic ("" or nothing) is
 * Charline for the owner, else the downloaded Piper voice; an Azure choice
 * without the owner's code falls back to automatic; a Piper choice needs its
 * download; a phone voice means no natural voice.
 */
export function naturalVoice(choice: string | null, owner: boolean = readOwnerCode() !== null): NaturalVoice | null {
  if (choice === null || choice === "") return owner ? azure(DEFAULT_CLOUD_VOICE) : readyPiper();
  if (choice.startsWith(CLOUD_PREFIX)) return owner ? azure(choice.slice(CLOUD_PREFIX.length)) : readyPiper();
  const p = piperVoiceOf(choice);
  if (p) return piperReady(p) ? piper(p) : null;
  return null;
}

/** Label of the natural voice a choice means, for the settings card. */
export function cloudVoiceLabel(choice: string | null, owner?: boolean): string | null {
  return naturalVoice(choice, owner)?.label ?? null;
}

/** Loads the on-phone voice ahead of time (driving mode), so the first announcement is quick. */
export function warmVoice(): void {
  const v = naturalVoice(readVoiceChoice().voice);
  if (v?.kind === "piper") warmPiper(v.voice);
}

let restUntil = 0;

function canPlay(now: number, needsNetwork = true): boolean {
  return (
    now >= restUntil &&
    typeof Audio !== "undefined" &&
    typeof fetch === "function" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    (!needsNetwork || typeof navigator === "undefined" || navigator.onLine !== false)
  );
}

const cache = new Map<string, Blob>();

function remember(key: string, blob: Blob): void {
  cache.set(key, blob);
  if (cache.size > CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/** A clip, or in a few words why there is none (for the journal of voice cuts). */
type Clip = Blob | string;

/** Clips on their way, so a line asked for ahead is not asked for twice. */
const coming = new Map<string, Promise<Clip>>();

function clipKey(text: string, nv: NaturalVoice, rate: number): string {
  return nv.kind === "azure" ? `${nv.voice}|${readLoudness()}|${text}` : `${nv.voice.id}|${rate}|${readLoudness()}|${text}`;
}

function getClip(text: string, nv: NaturalVoice, rate: number): Promise<Clip> {
  const key = clipKey(text, nv, rate);
  const already = coming.get(key);
  if (already) return already;
  const clip = fetchClip(text, nv, rate, key).finally(() => coming.delete(key));
  coming.set(key, clip);
  return clip;
}

/**
 * Asks for a line of the online voice ahead of time, so a dead spot at the
 * moment it is due costs neither a blank nor a change of voice (two stops on
 * 2026-12-23). A failure changes nothing: the line is asked for again when due.
 */
export function prepareClip(text: string, rate: number, now: number = Date.now()): void {
  const voice = naturalVoice(readVoiceChoice().voice);
  const said = text.trim();
  if (voice?.kind !== "azure" || said === "" || said.length > CLOUD_MAX_TEXT || !canPlay(now)) return;
  void getClip(said, voice, rate);
}

async function fetchClip(text: string, nv: NaturalVoice, rate: number, key: string): Promise<Clip> {
  const loudness = readLoudness();
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  if (nv.kind === "piper") {
    const raw = await piperClip(text, nv.voice, rate);
    if (!raw) return "no clip from the phone";
    const clip = await boostClip(raw, loudness);
    remember(key, clip);
    return clip;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "content-type": "application/json", [OWNER_HEADER]: readOwnerCode() ?? "" },
      body: JSON.stringify({ text, voice: nv.voice }),
      signal: ctrl.signal,
    });
    if (!res.ok) return `server ${res.status}`;
    const blob = await res.blob();
    if (blob.size === 0) return "empty clip";
    const clip = await boostClip(blob, loudness);
    remember(key, clip);
    return clip;
  } catch {
    // Network error or timeout: the caller's fallback speaks instead.
    return ctrl.signal.aborted ? `no answer in ${FETCH_TIMEOUT_MS / 1000} s` : "no network";
  } finally {
    clearTimeout(timer);
  }
}

export interface CloudLine {
  /** Playback speed, the same number the phone's voice would get. */
  rate: number;
  onStart: () => void;
  /** Called once the line has finished, played or not. */
  onDone: () => void;
  /** Says the line with the phone's voice instead. */
  fallback: () => void;
  /**
   * Asked just before the line would be heard: false drops it, said by nobody.
   * Only for a line that has become pointless while it waited (a stop already
   * passed in a fast simulation); on the road it is never given.
   */
  valid?: () => boolean;
}

interface Item extends CloudLine {
  /** For the journal of voice cuts. */
  text: string;
  engine: string;
  clip: Promise<Clip>;
  /** Piper already spoke at the right speed: play as is. */
  paced: boolean;
}

const queue: Item[] = [];
let current: Item | null = null;
let audio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let generation = 0;
let unlocked = false;
/** Whether the current clip has started playing (a hush then cuts it). */
let currentStarted = false;

/** Lines waiting or playing. */
export function cloudPending(): number {
  return queue.length + (current ? 1 : 0);
}

function element(): HTMLAudioElement {
  audio ??= new Audio();
  return audio;
}

/** A tenth of a second of silence, as a WAV file (8 kHz, 8-bit mono). */
function silentWav(): Blob {
  const samples = 800;
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + samples, true);
  ascii(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true);
  v.setUint32(28, 8000, true);
  v.setUint16(32, 1, true);
  v.setUint16(34, 8, true);
  ascii(36, "data");
  v.setUint32(40, samples, true);
  for (let i = 0; i < samples; i++) v.setUint8(44 + i, 128);
  return new Blob([buf], { type: "audio/wav" });
}

/**
 * Called inside a tap: iOS only lets an audio element play later on its own
 * once it has played during a gesture, so it plays a short silence now.
 */
export function unlockCloudAudio(force = false): void {
  if (force) unlocked = false;
  if (unlocked || !canPlay(Date.now(), false)) return;
  unlocked = true;
  const el = element();
  if (current) return; // already playing, so already allowed
  const url = URL.createObjectURL(silentWav());
  el.src = url;
  el.play().then(
    () => URL.revokeObjectURL(url),
    () => {
      unlocked = false;
      URL.revokeObjectURL(url);
    },
  );
}

function releaseUrl(): void {
  if (currentUrl) URL.revokeObjectURL(currentUrl);
  currentUrl = null;
}

/** Hands this line and every waiting one to the phone's voice, in order. */
function failOver(item: Item, cause: CutCause, detail?: string): void {
  logVoiceCut({ text: item.text, engine: item.engine, cause, retried: true, ...(detail !== undefined ? { detail } : {}) });
  restUntil = Date.now() + REST_AFTER_FAILURE_MS;
  const rest = queue.splice(0, queue.length);
  current = null;
  for (const it of [item, ...rest]) {
    it.onDone();
    it.fallback();
  }
}

/** Drops a line that became pointless while it waited, and goes on with the next. */
function dropStale(item: Item): boolean {
  if (!item.valid || item.valid()) return false;
  logVoiceCut({ text: item.text, engine: item.engine, cause: "stale-skipped" });
  current = null;
  item.onDone();
  void playNext();
  return true;
}

async function playNext(): Promise<void> {
  const item = queue.shift();
  if (!item) {
    current = null;
    return;
  }
  current = item;
  currentStarted = false;
  const gen = generation;
  if (dropStale(item)) return;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const blob = await Promise.race([
    item.clip,
    new Promise<string>((resolve) => {
      deadline = setTimeout(() => resolve(`${CLIP_DEADLINE_MS / 1000} s`), CLIP_DEADLINE_MS);
    }),
  ]);
  clearTimeout(deadline);
  if (gen !== generation) return;
  if (dropStale(item)) return;
  if (typeof blob === "string") {
    failOver(item, "clip-deadline", blob);
    return;
  }
  const el = element();
  releaseUrl();
  currentUrl = URL.createObjectURL(blob);
  el.src = currentUrl;
  el.playbackRate = item.paced ? 1 : Math.min(1.5, Math.max(0.75, item.rate));
  let settled = false;
  let started = false;
  let resumes = 0;
  /** Cut short and about to play on: the pause we ask for ourselves is no news. */
  let resuming = false;
  let stuck: ReturnType<typeof setTimeout> | undefined;
  let progress: ReturnType<typeof setInterval> | undefined;
  let resumeTimer: ReturnType<typeof setTimeout> | undefined;
  // The element can stay silent without any event (iOS: playback interrupted,
  // a play() that never settles): then the queue would hold every later line
  // and Ève would fall mute (simulation x8, 2026-12-20). A watchdog ends it.
  const watch = (ms: number) => {
    clearTimeout(stuck);
    stuck = setTimeout(() => finish(started && playedToEnd(), "watchdog"), ms);
  };
  // A clip that started then stalled was not heard to the end: the phone's
  // voice says it again rather than drop it (and a broken element would
  // otherwise drop every later line in silence).
  const playedToEnd = () => {
    const seconds = Number(el.duration);
    const at = Number(el.currentTime);
    return Number.isFinite(seconds) && seconds > 0 && Number.isFinite(at) && at >= seconds - END_SLACK_S;
  };
  const where = () => {
    const at = Number(el.currentTime);
    const len = Number(el.duration);
    return Number.isFinite(at) && Number.isFinite(len) ? ` at ${at.toFixed(1)}/${len.toFixed(1)} s` : "";
  };
  const finish = (ok: boolean, why = "ended") => {
    if (settled || gen !== generation) return;
    settled = true;
    clearTimeout(stuck);
    clearInterval(progress);
    clearTimeout(resumeTimer);
    el.onended = null;
    el.onerror = null;
    el.onpause = null;
    el.onloadedmetadata = null;
    if (started) noteLineEnd(ok && resumes === 0 ? (Number(el.duration) * 1000) / (el.playbackRate || 1) : undefined);
    if (!ok) {
      // Silence the element first: the phone's voice must never talk over it.
      el.pause();
      releaseUrl();
      failOver(item, "audio-failed", `${why}${started ? ", started" : ", not started"}${where()}`);
      return;
    }
    releaseUrl();
    current = null;
    item.onDone();
    void playNext();
  };
  // A clip cut short plays on from where it stopped. Handing it to the phone's
  // voice at once made Ève say "Prochain", then "Prochain" again in another
  // voice, itself often cut by the same interruption (Thierry, 2026-12-23).
  const cutShort = (why: string) => {
    if (settled || gen !== generation) return;
    if (playedToEnd() || resumes >= (why === "no-progress" ? 1 : MAX_RESUMES)) {
      finish(playedToEnd(), why);
      return;
    }
    resumes++;
    resuming = true;
    clearInterval(progress);
    logVoiceCut({ text: item.text, engine: item.engine, cause: "audio-failed", detail: `${why}${where()}, played on`, retried: true });
    el.pause();
    resumeTimer = setTimeout(() => {
      if (settled || gen !== generation) return;
      el.currentTime = Math.max(0, Number(el.currentTime) - RESUME_REWIND_S);
      watchLength();
      void play();
    }, RESUME_DELAY_MS);
  };
  // Some players report the end too soon: unless the clip got there, play it on.
  el.onended = () => {
    if (started && !resuming && Number(el.duration) > 0 && !playedToEnd()) cutShort("ended-early");
    else finish(true);
  };
  el.onerror = () => finish(false, "error");
  // iOS pauses the element on its own when something else takes the sound (a
  // call, Siri, a notification, another app): before, the line stayed cut until
  // the watchdog, seconds later. A natural end also pauses, just before "ended".
  el.onpause = () => {
    if (started && !resuming) cutShort("pause");
  };
  const watchLength = () => {
    const seconds = Number(el.duration);
    if (Number.isFinite(seconds) && seconds > 0) watch((seconds * 1000) / (el.playbackRate || 1) + STUCK_MARGIN_MS);
  };
  el.onloadedmetadata = watchLength;
  watch(STUCK_MAX_MS);
  const play = () => el.play().then(
    () => {
      if (gen !== generation || settled) return;
      resuming = false;
      if (!started) {
        started = true;
        currentStarted = true;
        noteLineStart(item.text, item.engine);
        item.onStart();
      }
      // A clip frozen halfway (iOS) is noticed after a couple of seconds, not
      // after its whole length plus the margin: the blank in the middle of an
      // announcement was that wait (simulation, 2026-12-21).
      let lastAt = Number(el.currentTime);
      let since = Date.now();
      progress = setInterval(() => {
        if (settled || gen !== generation) {
          clearInterval(progress); // hushed or ended elsewhere: nothing left to watch
          return;
        }
        const at = Number(el.currentTime);
        if (at !== lastAt) {
          lastAt = at;
          since = Date.now();
        } else if (Date.now() - since >= (resumes > 0 ? NO_PROGRESS_AGAIN_MS : NO_PROGRESS_MS) && !el.ended) {
          cutShort("no-progress");
        }
      }, PROGRESS_CHECK_MS);
    },
    () => finish(false, "play-rejected"),
  );
  void play();
}

/**
 * Queues a line in the natural voice. Returns false when it cannot take it
 * (phone voice chosen, nothing downloaded, offline for Charline, resting, too long): the caller speaks
 * it with the phone's voice.
 */
export function cloudSay(text: string, line: CloudLine, now: number = Date.now()): boolean {
  const voice = naturalVoice(readVoiceChoice().voice);
  const said = text.trim();
  if (!voice || said === "" || said.length > CLOUD_MAX_TEXT || !canPlay(now, voice.kind === "azure")) return false;
  if (voice.kind === "piper" && !piperLoaded(voice.voice)) {
    // Not loaded yet (first line, or the voice was just changed): the phone's
    // voice says this one at once, Piper takes the next ones. Waiting here
    // made the deadline fail and the natural voice rest a whole minute, so a
    // new choice was never heard (Thierry, 2026-12-20).
    warmPiper(voice.voice);
    return false;
  }
  queue.push({ ...line, text: said, engine: voice.kind, clip: getClip(said, voice, line.rate), paced: voice.kind === "piper" });
  if (!current) void playNext();
  return true;
}

/** Stops the cloud voice and forgets every waiting line. `why` goes to the journal of voice cuts. */
export function hushCloud(why = "hush"): void {
  if (current && currentStarted) {
    noteLineEnd();
    logVoiceCut({ text: current.text, engine: current.engine, cause: "cut-by-app", detail: why });
  }
  currentStarted = false;
  generation++;
  queue.length = 0;
  current = null;
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
    audio.onpause = null;
    audio.pause();
    audio.removeAttribute("src");
  }
  releaseUrl();
}

/** For tests only: back to a fresh start. */
export function resetCloudVoice(): void {
  hushCloud();
  audio = null;
  unlocked = false;
  restUntil = 0;
  cache.clear();
  coming.clear();
}
