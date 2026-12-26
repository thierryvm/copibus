/**
 * Build-time files for Ève's ears: the French speech recogniser that runs on
 * the driver's phone. Served at /oreille/<version>/, fetched only when a
 * driver installs the microphone (ears.ts). The ONNX runtime is the one Piper
 * already uses, so it is served once, with the voices.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CACHE, fetchPinned, version } from "./voiceAssets.ts";

/** Kroko French, as the sherpa-onnx project publishes it, pinned. */
const EARS_MODEL = {
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06.tar.bz2",
  sha256: "e6ffd3dc43725cd6c8137b05c739f15607d0df946b9b90eb141e10059efca024",
} as const;
const EARS_MODEL_FILES = ["encoder.onnx", "decoder.onnx", "joiner.onnx", "tokens.txt"] as const;

const DIR = join(CACHE, EARS_MODEL.sha256.slice(0, 12));

/** Versioned folder: a new engine or model gets new URLs, so a cached copy is never stale. */
export function earsBase(): string {
  const h = createHash("sha256").update(`ort ${version("onnxruntime-web")} ${EARS_MODEL.sha256}`);
  return `oreille/${h.digest("hex").slice(0, 10)}`;
}

/** Downloads (once) and unpacks the pinned model; fails the build on a bad checksum. */
export async function ensureEarsModel(log: (line: string) => void = () => {}): Promise<void> {
  if (EARS_MODEL_FILES.every((name) => existsSync(join(DIR, name)))) return;
  log("copibus-voix: downloading the speech recogniser");
  const files = await fetchPinned(EARS_MODEL.url, EARS_MODEL.sha256);
  mkdirSync(DIR, { recursive: true });
  for (const name of EARS_MODEL_FILES) {
    const entry = [...files].find(([path]) => path.endsWith(`/${name}`));
    if (!entry) throw new Error(`copibus-voix: ${name} missing from the archive`);
    writeFileSync(join(DIR, name), entry[1]);
  }
}

/** Every file served under /oreille/<version>/, by name. */
export function earsFiles(): Record<string, Uint8Array> {
  const base = earsBase();
  const files = EARS_MODEL_FILES.map((name) => [`${base}/${name}`, readFileSync(join(DIR, name))] as const);
  return { ...Object.fromEntries(files), [`${base}/LICENCES.txt`]: new TextEncoder().encode(LICENCES) };
}

const LICENCES = `Micro d'Ève (reconnaissance vocale sur le téléphone), fichiers servis tels quels.

- Modèle « Kroko ASR » français, version communautaire, par Banafo : https://huggingface.co/Banafo/Kroko-ASR
  Licence CC BY-SA (https://creativecommons.org/licenses/by-sa/4.0/). Modèle non modifié.
- Archive republiée par le projet sherpa-onnx (k2-fsa, Apache-2.0) : https://github.com/k2-fsa/sherpa-onnx
- Moteur ONNX Runtime Web (onnxruntime-web) : licence MIT, Microsoft.
`;
