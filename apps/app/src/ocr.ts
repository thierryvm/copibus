/**
 * Reads pictures on the phone with Tesseract (WebAssembly), free and offline
 * once its files are cached: nothing is sent anywhere (ADR 0011). The engine,
 * its core and the French model are served by the app at __OCR_BASE__.
 */

export interface OcrProgress {
  /** Pictures already read. */
  readonly done: number;
  readonly total: number;
  /** "loading" while the engine and the model download, then "reading". */
  readonly phase: "loading" | "reading";
  /** 0 to 100 within the current phase. */
  readonly percent: number;
}

/**
 * How Tesseract splits the page. "sparse" (PSM 11) keeps the Obs boxes of the
 * Mon planning screenshots (ADR 0011); a binder sheet is a printed table, read
 * best as one column ("auto", PSM 3) and as a uniform block ("block", PSM 6):
 * the two readings make different mistakes, so the sheet parser gets both.
 */
export type OcrLayout = "sparse" | "auto" | "block";

/**
 * Thrown when the engine cannot do its job: no network, a network too slow,
 * WebAssembly refused by the page (its Content-Security-Policy), an engine that
 * does not start, or a picture the engine failed on (often a phone short of memory).
 */
export class OcrEngineError extends Error {
  constructor(
    readonly reason: "offline" | "slow" | "blocked" | "start" | "read",
    /** For "read": the 1-based number of the picture the engine failed on. */
    readonly picture?: number,
  ) {
    super(`ocr engine: ${reason}`);
  }
}

/** The smallest valid WebAssembly module: the magic number and version 1. */
const EMPTY_WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);

/**
 * Whether this page may compile WebAssembly. A Content-Security-Policy without
 * 'wasm-unsafe-eval' forbids it, and the Tesseract worker then never answers:
 * the reading waited a minute, then said the engine had not started (iPhone, 2026-12-19).
 */
export function wasmAllowed(wasm: typeof WebAssembly | undefined = globalThis.WebAssembly): boolean {
  if (!wasm) return false;
  try {
    new wasm.Module(EMPTY_WASM);
    return true;
  } catch {
    return false;
  }
}

/** The core file Tesseract's worker will ask for on this phone (same feature test as the worker). */
async function coreFile(): Promise<string> {
  const { simd, relaxedSimd } = await import("wasm-feature-detect");
  if (await relaxedSimd()) return "core/tesseract-core-relaxedsimd-lstm.wasm.js";
  if (await simd()) return "core/tesseract-core-simd-lstm.wasm.js";
  return "core/tesseract-core-lstm.wasm.js";
}

/** Nothing received for this long while downloading: the network is too slow to go on. */
const STALL_MS = 30_000;
/** The engine should start within this once its files are on the phone. */
const START_MS = 60_000;

let fetched: Promise<void> | null = null;

/**
 * Downloads the engine files once (the service worker then keeps them), with
 * the bytes received so far. Called when the Scanner opens, so that the engine
 * is usually on the phone before the driver has picked the photos.
 */
export function prefetchOcr(onBytes?: (received: number, total: number) => void): Promise<void> {
  if (fetched) {
    if (onBytes) void fetched.then(() => onBytes(1, 1), () => undefined);
    return fetched;
  }
  const run = (async () => {
    const files = ["worker.min.js", await coreFile(), "lang/fra.traineddata.gz"];
    // Sizes of the files as shipped (Content-Length may be missing once compressed).
    const expected = 111_307 + 3_900_000 + 707_406;
    let received = 0;
    for (const name of files) {
      const response = await fetchWithStall(`${__OCR_BASE__}/${name}`, (n) => {
        received += n;
        onBytes?.(Math.min(received, expected), expected);
      });
      if (!response.ok) throw new OcrEngineError("start");
    }
    onBytes?.(expected, expected);
  })();
  fetched = run.catch((error: unknown) => {
    fetched = null;
    throw error;
  });
  return fetched;
}

async function fetchWithStall(url: string, onChunk: (bytes: number) => void): Promise<Response> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new OcrEngineError("offline");
  const controller = new AbortController();
  let timer = setTimeout(() => controller.abort(), STALL_MS);
  const poke = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), STALL_MS);
  };
  try {
    const response = await fetch(url, { signal: controller.signal });
    const reader = response.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        poke();
        onChunk(value.byteLength);
      }
    } else {
      await response.arrayBuffer();
    }
    return response;
  } catch (error) {
    if (error instanceof OcrEngineError) throw error;
    throw new OcrEngineError(controller.signal.aborted ? "slow" : "offline");
  } finally {
    clearTimeout(timer);
  }
}

/** Longest side of a picture handed to the engine: a 12-megapixel photo is slow and can run an iPhone out of memory. */
const MAX_SIDE = 2600;

/** The picture, scaled down when it is larger than the engine needs. */
async function fitted(picture: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return picture;
  try {
    const bitmap = await createImageBitmap(picture);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) {
      bitmap.close();
      return picture;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    canvas.width = 0;
    canvas.height = 0;
    return blob ?? picture;
  } catch {
    return picture;
  }
}

/** The text of each picture, in the order given; with several layouts, their texts are joined by a "=== PSM" line. */
export async function readPictures(
  pictures: readonly Blob[],
  onProgress: (p: OcrProgress) => void,
  signal?: AbortSignal,
  layouts: readonly OcrLayout[] = ["sparse"],
): Promise<string[]> {
  let done = 0;
  let reading = false;
  // The download first, with real progress: a slow network shows, and stops, instead of a frozen screen.
  await prefetchOcr((received, total) =>
    onProgress({ done, total: pictures.length, phase: "loading", percent: Math.round((received / total) * 90) }),
  );
  if (signal?.aborted) throw new DOMException("aborted", "AbortError");
  // The worker gets the same headers: fail at once instead of waiting for a worker that never answers.
  if (!wasmAllowed()) throw new OcrEngineError("blocked");
  const Tesseract = await import("tesseract.js");
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const started = Tesseract.createWorker("fra", Tesseract.OEM.LSTM_ONLY, {
    workerPath: `${__OCR_BASE__}/worker.min.js`,
    corePath: `${__OCR_BASE__}/core`,
    langPath: `${__OCR_BASE__}/lang`,
    // The worker script comes from our own origin: no blob URL needed.
    workerBlobURL: false,
    logger: (m) => {
      const percent = reading ? Math.round(m.progress * 100) : 90 + Math.round(m.progress * 10);
      onProgress({ done, total: pictures.length, phase: reading ? "reading" : "loading", percent });
    },
  });
  const worker = await Promise.race([
    started,
    new Promise<never>((_, reject) => {
      startTimer = setTimeout(() => {
        // A worker that starts later must not stay behind.
        void started.then((w) => w.terminate(), () => undefined);
        reject(new OcrEngineError("start"));
      }, START_MS);
    }),
  ]).finally(() => clearTimeout(startTimer));
  // Terminating the worker makes a running recognize() reject at once.
  const stop = () => void worker.terminate();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const modes = { sparse: Tesseract.PSM.SPARSE_TEXT, auto: Tesseract.PSM.AUTO, block: Tesseract.PSM.SINGLE_BLOCK };
    reading = true;
    const texts: string[] = [];
    for (const original of pictures) {
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      onProgress({ done, total: pictures.length, phase: "reading", percent: 0 });
      const picture = await fitted(original);
      const parts: string[] = [];
      for (const layout of layouts) {
        if (signal?.aborted) throw new DOMException("aborted", "AbortError");
        let text: string;
        try {
          await worker.setParameters({ tessedit_pageseg_mode: modes[layout] });
          text = (await worker.recognize(picture)).data.text;
        } catch (error) {
          if (signal?.aborted) throw new DOMException("aborted", "AbortError");
          console.error(error);
          throw new OcrEngineError("read", done + 1);
        }
        parts.push(layouts.length > 1 ? `=== PSM ${modes[layout]}\n${text}` : text);
      }
      texts.push(parts.join("\n"));
      done += 1;
    }
    onProgress({ done, total: pictures.length, phase: "reading", percent: 100 });
    return texts;
  } finally {
    signal?.removeEventListener("abort", stop);
    if (!signal?.aborted) await worker.terminate();
  }
}
