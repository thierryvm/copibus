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

/** The text of each picture, in the order given; PSM 11 (sparse text) keeps the Obs boxes (ADR 0011). */
export async function readPictures(pictures: readonly Blob[], onProgress: (p: OcrProgress) => void): Promise<string[]> {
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
  try {
    await worker.setParameters({ tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT });
    reading = true;
    const texts: string[] = [];
    for (const picture of pictures) {
      onProgress({ done, total: pictures.length, phase: "reading", percent: 0 });
      const { data } = await worker.recognize(picture);
      texts.push(data.text);
      done += 1;
    }
    onProgress({ done, total: pictures.length, phase: "reading", percent: 100 });
    return texts;
  } finally {
    await worker.terminate();
  }
}
