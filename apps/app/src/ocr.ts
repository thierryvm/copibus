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

/** The text of each picture, in the order given; with several layouts, their texts are joined by a "=== PSM" line. */
export async function readPictures(
  pictures: readonly Blob[],
  onProgress: (p: OcrProgress) => void,
  signal?: AbortSignal,
  layouts: readonly OcrLayout[] = ["sparse"],
): Promise<string[]> {
  const Tesseract = await import("tesseract.js");
  let done = 0;
  let reading = false;
  const worker = await Tesseract.createWorker("fra", Tesseract.OEM.LSTM_ONLY, {
    workerPath: `${__OCR_BASE__}/worker.min.js`,
    corePath: `${__OCR_BASE__}/core`,
    langPath: `${__OCR_BASE__}/lang`,
    // The worker script comes from our own origin: no blob URL needed.
    workerBlobURL: false,
    logger: (m) => {
      const percent = Math.round(m.progress * 100);
      onProgress({ done, total: pictures.length, phase: reading ? "reading" : "loading", percent });
    },
  });
  // Terminating the worker makes a running recognize() reject at once.
  const stop = () => void worker.terminate();
  signal?.addEventListener("abort", stop, { once: true });
  try {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    const modes = { sparse: Tesseract.PSM.SPARSE_TEXT, auto: Tesseract.PSM.AUTO, block: Tesseract.PSM.SINGLE_BLOCK };
    reading = true;
    const texts: string[] = [];
    for (const picture of pictures) {
      if (signal?.aborted) throw new DOMException("aborted", "AbortError");
      onProgress({ done, total: pictures.length, phase: "reading", percent: 0 });
      const parts: string[] = [];
      for (const layout of layouts) {
        if (signal?.aborted) throw new DOMException("aborted", "AbortError");
        await worker.setParameters({ tessedit_pageseg_mode: modes[layout] });
        const { data } = await worker.recognize(picture);
        parts.push(layouts.length > 1 ? `=== PSM ${modes[layout]}\n${data.text}` : data.text);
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
