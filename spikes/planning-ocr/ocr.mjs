// Phase 0 spike: run Tesseract (WASM, local, free) on planning screenshots.
//
// Usage: node ocr.mjs <out_dir> <image> [<image> ...]
//
// Writes <out_dir>/<image-basename>.txt and prints timing per image.
// The screenshots and the OCR text are personal data: <out_dir> must be a
// git-ignored folder (data/raw/ or docs/cadrage/exemples/).
// The text is never printed to the console, only line counts.
//
// Network: on first run tesseract.js downloads the "fra" model from its
// default CDN (jsDelivr) and caches it as fra.traineddata in the current
// folder (git-ignored). Only the model comes down; no image goes up. The
// app will serve a pinned, checksummed model itself (ADR 0011, decision 4).

import { mkdir, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { createWorker } from "tesseract.js";

const [outDir, ...images] = process.argv.slice(2);
if (!outDir || images.length === 0) {
  console.error("usage: node ocr.mjs <out_dir> <image> [<image> ...]");
  process.exit(2);
}

await mkdir(outDir, { recursive: true });

const t0 = performance.now();
const worker = await createWorker("fra");
// PSM 11 (sparse text): the default single-block mode drops the "Obs" boxes,
// which sit apart from the timeline (measured on the 8 Wednesday captures).
await worker.setParameters({ tessedit_pageseg_mode: "11" });
console.log(`worker ready in ${Math.round(performance.now() - t0)} ms`);

for (const img of images) {
  const t = performance.now();
  const { data } = await worker.recognize(img);
  const ms = Math.round(performance.now() - t);
  const name = basename(img, extname(img));
  await writeFile(join(outDir, `${name}.txt`), data.text, "utf8");
  const lines = data.text.split("\n").filter((l) => l.trim()).length;
  console.log(`${name}: ${lines} lines, confidence ${Math.round(data.confidence)}, ${ms} ms`);
}

await worker.terminate();
