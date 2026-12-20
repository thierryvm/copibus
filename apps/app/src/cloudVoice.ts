/**
 * Eve's natural Belgian voice: neural speech made by /api/tts (Azure, free tier)
 * and played through one shared audio element.
 *
 * It is only a better voice, never a requirement: offline, past the free quota,
 * or on any error, the caller's fallback speaks with the phone's own voice, and
 * after a failure the cloud voice rests a minute so a dead link costs no delay.
 */
import { readVoiceChoice } from "./settings.ts";

export const CLOUD_PREFIX = "azure:";
export const DEFAULT_CLOUD_VOICE = "fr-BE-CharlineNeural";
export const CLOUD_VOICES: readonly { id: string; label: string }[] = [
  { id: `${CLOUD_PREFIX}fr-BE-CharlineNeural`, label: "Charline (voix belge naturelle, en ligne)" },
  { id: `${CLOUD_PREFIX}fr-BE-GerardNeural`, label: "Gérard (voix belge, en ligne)" },
];
const KNOWN = new Set(CLOUD_VOICES.map((v) => v.id.slice(CLOUD_PREFIX.length)));

/** Same cap as the server: a longer text goes to the phone's voice. */
export const CLOUD_MAX_TEXT = 500;
const FETCH_TIMEOUT_MS = 5_000;
const REST_AFTER_FAILURE_MS = 60_000;
const CACHE_SIZE = 30;

/**
 * The cloud voice a saved choice means: automatic ("" or nothing) is Charline,
 * an "azure:" choice is that voice, and a phone voice means no cloud voice.
 */
export function cloudVoiceName(choice: string | null): string | null {
  if (choice === null || choice === "") return DEFAULT_CLOUD_VOICE;
  if (!choice.startsWith(CLOUD_PREFIX)) return null;
  const name = choice.slice(CLOUD_PREFIX.length);
  return KNOWN.has(name) ? name : null;
}

/** Label of the cloud voice a choice means, for the settings card. */
export function cloudVoiceLabel(choice: string | null): string | null {
  const name = cloudVoiceName(choice);
  return CLOUD_VOICES.find((v) => v.id === `${CLOUD_PREFIX}${name ?? ""}`)?.label ?? null;
}

let restUntil = 0;

function canPlay(now: number): boolean {
  return (
    now >= restUntil &&
    typeof Audio !== "undefined" &&
    typeof fetch === "function" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    (typeof navigator === "undefined" || navigator.onLine !== false)
  );
}

const cache = new Map<string, Blob>();

async function fetchClip(text: string, voice: string): Promise<Blob | null> {
  const key = `${voice}|${text}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("/api/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, voice }),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size === 0) return null;
    cache.set(key, blob);
    if (cache.size > CACHE_SIZE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return blob;
  } catch {
    // Network error or timeout: the caller's fallback speaks instead.
    return null;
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
}

interface Item extends CloudLine {
  clip: Promise<Blob | null>;
}

const queue: Item[] = [];
let current: Item | null = null;
let audio: HTMLAudioElement | null = null;
let currentUrl: string | null = null;
let generation = 0;
let unlocked = false;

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
export function unlockCloudAudio(): void {
  if (unlocked || !canPlay(Date.now())) return;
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
function failOver(item: Item): void {
  restUntil = Date.now() + REST_AFTER_FAILURE_MS;
  const rest = queue.splice(0, queue.length);
  current = null;
  for (const it of [item, ...rest]) {
    it.onDone();
    it.fallback();
  }
}

async function playNext(): Promise<void> {
  const item = queue.shift();
  if (!item) {
    current = null;
    return;
  }
  current = item;
  const gen = generation;
  const blob = await item.clip;
  if (gen !== generation) return;
  if (!blob) {
    failOver(item);
    return;
  }
  const el = element();
  releaseUrl();
  currentUrl = URL.createObjectURL(blob);
  el.src = currentUrl;
  el.playbackRate = Math.min(1.5, Math.max(0.75, item.rate));
  let settled = false;
  const finish = (ok: boolean) => {
    if (settled || gen !== generation) return;
    settled = true;
    el.onended = null;
    el.onerror = null;
    releaseUrl();
    if (!ok) {
      failOver(item);
      return;
    }
    current = null;
    item.onDone();
    void playNext();
  };
  el.onended = () => finish(true);
  el.onerror = () => finish(false);
  el.play().then(
    () => {
      if (gen === generation && !settled) item.onStart();
    },
    () => finish(false),
  );
}

/**
 * Queues a line in the cloud voice. Returns false when the cloud voice cannot
 * take it (phone voice chosen, offline, resting, too long): the caller speaks
 * it with the phone's voice.
 */
export function cloudSay(text: string, line: CloudLine, now: number = Date.now()): boolean {
  const voice = cloudVoiceName(readVoiceChoice().voice);
  const said = text.trim();
  if (!voice || said === "" || said.length > CLOUD_MAX_TEXT || !canPlay(now)) return false;
  queue.push({ ...line, clip: fetchClip(said, voice) });
  if (!current) void playNext();
  return true;
}

/** Stops the cloud voice and forgets every waiting line. */
export function hushCloud(): void {
  generation++;
  queue.length = 0;
  current = null;
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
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
}
