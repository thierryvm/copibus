/**
 * Piper: Ève's voice computed on the phone itself (free, offline, no account).
 * The driver downloads it once (engine + one model, about 80 MB) into the
 * app's own cache; then every line is made by a worker (piperWorker.ts) and
 * played like the online voice. Any failure hands the line to the phone's voice.
 */
import type { PiperRequest, PiperResponse } from "./piperProtocol.ts";

export const PIPER_PREFIX = "piper:";

export interface PiperVoice {
  id: string;
  name: string;
  label: string;
  model: string;
  /** Speaker number in a model that holds several voices. */
  speaker: number | null;
  /** Download size of the model, in megabytes. */
  sizeMb: number;
}

export const PIPER_VOICES: readonly PiperVoice[] = [
  { id: `${PIPER_PREFIX}jessica`, name: "Jessica", label: "Jessica, voix naturelle sur le téléphone", model: "fr_FR-upmc-medium", speaker: 0, sizeMb: 74 },
  { id: `${PIPER_PREFIX}siwis`, name: "Siwis", label: "Siwis, voix naturelle sur le téléphone", model: "fr_FR-siwis-medium", speaker: null, sizeMb: 61 },
];
// Ève is a woman: no man's voice here (Thierry, 2026-12-20). The upmc model's
// speaker 1 (Pierre) and the other French Piper voices were heard and left out.

/** The automatic choice: Jessica, picked by ear by Thierry (2026-12-20); Siwis is the other. */
export const DEFAULT_PIPER: PiperVoice = PIPER_VOICES[0] as PiperVoice;

/** Engine files, downloaded with the first voice: ONNX Runtime and the phonemizer (about 16 MB). */
export const ENGINE_FILES = ["ort-wasm-simd-threaded.wasm", "piper_phonemize.wasm", "piper_phonemize.data"] as const;
export const ENGINE_MB = 16;

const CACHE_NAME = "copibus-voix";
const READY_PREFIX = "copibus.voice.piper.";
/** Past this the worker is presumed stuck and is restarted (the line itself already went to the phone's voice after CLIP_DEADLINE_MS). */
const SPEAK_TIMEOUT_MS = 10_000;

const base = (): string => (typeof __VOICE_BASE__ === "string" ? `/${__VOICE_BASE__}` : "/voix/test");
const url = (name: string): string => `${base()}/${name}`;
const modelFiles = (model: string): string[] => [`${model}.onnx`, `${model}.onnx.json`];

/** The Piper voice a saved choice names, or null. */
export function piperVoiceOf(choice: string | null): PiperVoice | null {
  return PIPER_VOICES.find((v) => v.id === choice) ?? null;
}

/**
 * Whether this phone holds the model (and the engine), for this version of
 * the app. Read from a flag so the choice of voice is instant; a cache the
 * phone emptied behind our back is noticed at the first line, which then
 * goes to the phone's voice.
 */
export function piperReady(voice: PiperVoice): boolean {
  try {
    return localStorage.getItem(READY_PREFIX + voice.model) === base();
  } catch {
    return false;
  }
}

function setReady(model: string, ready: boolean): void {
  try {
    if (ready) localStorage.setItem(READY_PREFIX + model, base());
    else localStorage.removeItem(READY_PREFIX + model);
  } catch {
    // Not remembered: the voice will be offered for download again.
  }
}

/** Megabytes still to download for this voice (the engine counts once). */
export function piperDownloadMb(voice: PiperVoice): number {
  const engineThere = PIPER_VOICES.some((v) => piperReady(v));
  return voice.sizeMb + (engineThere ? 0 : ENGINE_MB);
}

/** Whether this browser can run Piper at all (cache, workers, WebAssembly). */
export function piperSupported(): boolean {
  return typeof caches !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly !== "undefined";
}

/** Downloads one file into a cache, counting the bytes; nothing to do when it is already there. */
export async function fetchInto(cache: Cache, path: string, onBytes: (n: number) => void): Promise<void> {
  if (await cache.match(path)) return;
  const res = await fetch(path, { cache: "no-store" });
  if (!res.ok || !res.body) throw new Error(`download ${res.status}`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onBytes(value.byteLength);
  }
  await cache.put(path, new Response(new Blob(chunks as BlobPart[]), { headers: { "content-type": res.headers.get("content-type") ?? "application/octet-stream" } }));
}

/**
 * Downloads the engine and this voice's model into the app's cache, reporting
 * progress from 0 to 1. Files of an older version are removed afterwards.
 */
export async function downloadPiper(voice: PiperVoice, onProgress: (fraction: number) => void = () => {}): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  const names = [...ENGINE_FILES, ...modelFiles(voice.model)];
  const totalBytes = piperDownloadMb(voice) * 1024 * 1024;
  let got = 0;
  onProgress(0);
  for (const name of names) {
    await fetchInto(cache, url(name), (n) => {
      got += n;
      onProgress(Math.min(0.99, got / totalBytes));
    });
  }
  // Ask the phone not to evict it: losing the voice on the road would be worse than 80 MB.
  void navigator.storage?.persist?.().catch(() => false);
  for (const request of await cache.keys()) {
    if (!new URL(request.url).pathname.startsWith(`${base()}/`)) await cache.delete(request);
  }
  setReady(voice.model, true);
  onProgress(1);
}

/** Removes every downloaded voice and the engine from this phone. */
export async function removePiper(): Promise<void> {
  for (const v of PIPER_VOICES) setReady(v.model, false);
  resetPiperWorker();
  if (typeof caches !== "undefined") await caches.delete(CACHE_NAME);
}

/** Mono float samples as a 16-bit WAV file. */
export function pcmToWav(pcm: Float32Array, sampleRate: number): Blob {
  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const ascii = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i));
  };
  ascii(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  ascii(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  ascii(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i] ?? 0));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, (r: PiperResponse) => void>();
let engineLoaded: Promise<void> | null = null;
const modelsLoaded = new Map<string, Promise<void>>();
/** The model the worker holds, ready to speak at once (one at a time: a phone has little memory). */
let modelInWorker: string | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./piperWorker.ts", import.meta.url), { type: "module" });
  w.onmessage = (event: MessageEvent<PiperResponse>) => {
    const done = waiting.get(event.data.id);
    waiting.delete(event.data.id);
    done?.(event.data);
  };
  w.onerror = () => resetPiperWorker();
  worker = w;
  return w;
}

/** Forgets the worker (crashed, or the voice was removed): the next line starts a fresh one. */
export function resetPiperWorker(): void {
  worker?.terminate();
  worker = null;
  engineLoaded = null;
  modelsLoaded.clear();
  modelInWorker = null;
  for (const done of waiting.values()) done({ type: "error", id: 0, reason: "reset" });
  waiting.clear();
}

type Body<T> = T extends unknown ? Omit<T, "id"> : never;

function call(req: Body<PiperRequest>, transfer: Transferable[] = []): Promise<PiperResponse> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    getWorker().postMessage({ ...req, id } as PiperRequest, transfer);
  });
}

async function cached(cache: Cache, name: string): Promise<ArrayBuffer> {
  const res = await cache.match(url(name));
  if (!res) throw new Error("missing");
  return res.arrayBuffer();
}

async function ok(p: Promise<PiperResponse>): Promise<void> {
  const r = await p;
  if (r.type === "error") throw new Error(r.reason);
}

function loadModel(model: string): Promise<void> {
  engineLoaded ??= (async () => {
    const cache = await caches.open(CACHE_NAME);
    const [ortWasm, phonemizerWasm, phonemizerData] = await Promise.all([
      cached(cache, ENGINE_FILES[0]),
      cached(cache, ENGINE_FILES[1]),
      cached(cache, ENGINE_FILES[2]),
    ]);
    await ok(call({ type: "engine", ortWasm, phonemizerWasm, phonemizerData }, [ortWasm, phonemizerWasm, phonemizerData]));
  })();
  let loaded = modelsLoaded.get(model);
  if (!loaded) {
    // The worker keeps only this model: the other one is loaded again when chosen.
    modelsLoaded.clear();
    loaded = engineLoaded.then(async () => {
      const cache = await caches.open(CACHE_NAME);
      const onnx = await cached(cache, `${model}.onnx`);
      const config = await (await cache.match(url(`${model}.onnx.json`)))?.text();
      if (!config) throw new Error("missing");
      await ok(call({ type: "model", model, onnx, config }, [onnx]));
      if (modelsLoaded.get(model) === loaded) modelInWorker = model;
    });
    modelsLoaded.set(model, loaded);
  }
  return loaded;
}

/**
 * Says a line with Piper: a WAV clip, or null when it cannot (not downloaded,
 * cache emptied by the phone, worker failure, too slow). `rate` is the speed
 * the phone's voice would get; Piper speaks it itself, without pitch change.
 */
export async function piperClip(text: string, voice: PiperVoice, rate = 1): Promise<Blob | null> {
  if (!piperSupported() || !piperReady(voice)) return null;
  try {
    // Loading the model may take a while on a phone: never cut short, the
    // line itself goes to the phone's voice meanwhile (cloudVoice's deadline).
    await loadModel(voice.model);
  } catch (error) {
    if (error instanceof Error && error.message === "missing") {
      // The phone emptied the cache: offer the download again.
      setReady(voice.model, false);
    }
    resetPiperWorker();
    return null;
  }
  const lengthScale = 1 / Math.min(1.5, Math.max(0.75, rate));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), SPEAK_TIMEOUT_MS);
  });
  try {
    const r = await Promise.race([call({ type: "speak", model: voice.model, text, speaker: voice.speaker, lengthScale }), timeout]);
    if (r === "timeout") {
      // A worker that stopped answering would hold every later line: start afresh.
      resetPiperWorker();
      return null;
    }
    return r.type === "audio" ? pcmToWav(r.pcm, r.sampleRate) : null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Whether this voice can speak at once: its model is loaded in the worker.
 * Until then Ève uses the phone's voice, so no line waits on a load that can
 * take several seconds on a phone (and every voice change is a new load).
 */
export function piperLoaded(voice: PiperVoice): boolean {
  return modelInWorker === voice.model && piperReady(voice);
}

/** Loads this voice and says whether it is ready: for the settings, which wait for it. */
export async function preparePiper(voice: PiperVoice): Promise<boolean> {
  if (!piperSupported() || !piperReady(voice)) return false;
  try {
    await loadModel(voice.model);
    return piperLoaded(voice);
  } catch (error) {
    if (error instanceof Error && error.message === "missing") setReady(voice.model, false);
    resetPiperWorker();
    return false;
  }
}

/** Loads the engine and model in the background (at « Préparer », or when the voice is chosen), so the first line comes quickly. */
export function warmPiper(voice: PiperVoice): void {
  if (!piperSupported() || !piperReady(voice)) return;
  loadModel(voice.model).catch(() => resetPiperWorker());
}
