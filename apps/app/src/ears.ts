/**
 * Ève's ears: speech to text computed on the phone (free, offline, no
 * account). The driver installs them once, into the app's own cache. The
 * recogniser takes a few hundred megabytes of memory while it works, so it is
 * loaded when he talks and dropped soon after.
 */
import type { EarsRequest, EarsResponse } from "./earsProtocol.ts";
import { fetchInto } from "./piperVoice.ts";

const CACHE_NAME = "copibus-oreille";
const READY_KEY = "copibus.ears";
const MODEL_FILES = ["encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt"] as const;
const MODEL_MB = 68;
const ENGINE_MB = 14;
/** What the button announces: a little less when a voice of Ève already brought the engine. */
export const EARS_MB = MODEL_MB + ENGINE_MB;
/** Past this the phone is presumed stuck: the driver is told, never left waiting. */
const HEAR_TIMEOUT_MS = 20_000;
/** Kept ready between two questions, then the memory goes back to the phone. */
const IDLE_MS = 45_000;

const base = (): string => `/${__EARS_BASE__}`;
/** The engine Piper uses too: served, and maybe already downloaded, with the voices. */
const engineUrl = (): string => `/${__VOICE_BASE__}/ort-wasm-simd-threaded.wasm`;
const urls = (): string[] => [engineUrl(), ...MODEL_FILES.map((name) => `${base()}/${name}`)];

/** Whether this browser can record and run the recogniser at all. */
export function earsSupported(): boolean {
  return (
    typeof caches !== "undefined" &&
    typeof Worker !== "undefined" &&
    typeof WebAssembly !== "undefined" &&
    typeof MediaRecorder !== "undefined" &&
    typeof OfflineAudioContext !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function"
  );
}

export function earsReady(): boolean {
  try {
    return localStorage.getItem(READY_KEY) === base();
  } catch {
    return false;
  }
}

function setReady(ready: boolean): void {
  try {
    if (ready) localStorage.setItem(READY_KEY, base());
    else localStorage.removeItem(READY_KEY);
  } catch {
    // Not remembered: the download is offered again, and finds its files there.
  }
}

/** Downloads the recogniser once, reporting progress from 0 to 1; older versions are removed afterwards. */
export async function downloadEars(onProgress: (fraction: number) => void = () => {}): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  let got = 0;
  onProgress(0);
  for (const url of urls()) {
    // From any cache of the app: Piper may have brought the engine.
    const there = await caches.match(url);
    if (there) await cache.put(url, there);
    else
      await fetchInto(cache, url, (n) => {
        got += n;
        onProgress(Math.min(0.99, got / (EARS_MB * 1024 * 1024)));
      });
  }
  // Ask the phone not to evict it: "only once" must stay true.
  void navigator.storage?.persist?.().catch(() => false);
  const wanted = new Set(urls());
  for (const request of await cache.keys()) {
    if (!wanted.has(new URL(request.url).pathname)) await cache.delete(request);
  }
  setReady(true);
  onProgress(1);
}

export async function removeEars(): Promise<void> {
  setReady(false);
  restEars();
  await caches.delete(CACHE_NAME);
}

let worker: Worker | null = null;
let loaded: Promise<void> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let nextId = 1;
const waiting = new Map<number, (r: EarsResponse) => void>();

/** Frees the recogniser's memory; the next question loads it again. */
export function restEars(): void {
  clearTimeout(idle);
  worker?.terminate();
  worker = null;
  loaded = null;
  for (const done of waiting.values()) done({ type: "error", id: 0, reason: "reset" });
  waiting.clear();
}

type Body<T> = T extends unknown ? Omit<T, "id"> : never;

async function call(req: Body<EarsRequest>, transfer: Transferable[]): Promise<EarsResponse> {
  if (!worker) {
    worker = new Worker(new URL("./earsWorker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (event: MessageEvent<EarsResponse>) => {
      const done = waiting.get(event.data.id);
      waiting.delete(event.data.id);
      done?.(event.data);
    };
    worker.onerror = () => restEars();
  }
  const id = nextId++;
  const target = worker;
  const answer = await new Promise<EarsResponse>((resolve) => {
    waiting.set(id, resolve);
    target.postMessage({ ...req, id } as EarsRequest, transfer);
  });
  if (answer.type === "error") throw new Error(answer.reason);
  return answer;
}

async function load(): Promise<void> {
  const cache = await caches.open(CACHE_NAME);
  const files = await Promise.all(urls().map((url) => cache.match(url)));
  if (files.some((f) => !f)) {
    // The phone emptied the cache, or a new version of the app wants new files.
    setReady(false);
    throw new Error("missing");
  }
  const [ortWasm, encoder, decoder, joiner, tokens] = await Promise.all(files.map((f) => (f as Response).arrayBuffer()));
  if (!ortWasm || !encoder || !decoder || !joiner || !tokens) throw new Error("missing");
  await call({ type: "load", ortWasm, encoder, decoder, joiner, tokens: new TextDecoder().decode(tokens) }, [ortWasm, encoder, decoder, joiner]);
}

/** Loads the recogniser: called as soon as the driver starts talking, so it is ready when he stops. */
export function wakeEars(): Promise<void> {
  clearTimeout(idle);
  loaded ??= load().catch((error: unknown) => {
    restEars();
    throw error;
  });
  return loaded;
}

/** What was said in this 16 kHz sound, "" when nothing was understood. Throws when the phone cannot do it. */
export async function hear(pcm: Float32Array): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      restEars();
      reject(new Error("timeout"));
    }, HEAR_TIMEOUT_MS);
  });
  const work = async () => {
    await wakeEars();
    const answer = await call({ type: "hear", pcm }, [pcm.buffer]);
    return answer.type === "text" ? answer.text : "";
  };
  try {
    return await Promise.race([work(), tooLong]);
  } finally {
    clearTimeout(timer);
    clearTimeout(idle);
    idle = setTimeout(restEars, IDLE_MS);
  }
}
