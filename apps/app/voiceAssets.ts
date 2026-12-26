/**
 * Build-time files for Piper, the voice that runs on the driver's phone
 * (offline, free, no account): the ONNX runtime, the espeak-ng phonemizer and
 * two French voice models. Served by the app at /voix/<version>/ and fetched
 * only when a driver downloads the voice (never precached).
 *
 * The models are not on npm: they come from the sherpa-onnx "tts-models"
 * release on GitHub (the official Piper voices, repackaged), pinned by SHA-256
 * and cached in node_modules/.cache. Full quality only: the int8 copies (a
 * third of the size) add a background hiss heard on the road test (2026-12-20).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
/** onnxruntime-web exports no package.json: find its folder from one of its files. */
const pkgDir = (name: string) =>
  name === "onnxruntime-web" ? dirname(dirname(require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm"))) : dirname(require.resolve(`${name}/package.json`));
export const version = (name: string) => (JSON.parse(readFileSync(join(pkgDir(name), "package.json"), "utf8")) as { version: string }).version;

/** The voice models, as sherpa-onnx publishes them (tar.bz2), pinned. */
export const VOICE_MODELS = [
  {
    model: "fr_FR-siwis-medium",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-fr_FR-siwis-medium.tar.bz2",
    sha256: "375909aa30842b3a4efa10b1beb1d761af792960ae6873b4d53889f96c66195b",
  },
  {
    model: "fr_FR-upmc-medium",
    url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-fr_FR-upmc-medium.tar.bz2",
    sha256: "e9830a331a16f6cc5ef3116a287065e015d3495c3f56b974889a266da7f89a7f",
  },
] as const;

/** Versioned folder: new engine or new models get new URLs, so a cached copy is never stale. */
export function voiceBase(): string {
  const h = createHash("sha256");
  h.update(`ort ${version("onnxruntime-web")} piper ${version("@diffusionstudio/piper-wasm")}`);
  for (const m of VOICE_MODELS) h.update(m.sha256);
  return `voix/${h.digest("hex").slice(0, 10)}`;
}

// fileURLToPath, not URL.pathname: on Windows the latter gives "/C:/…", which join() turns into "C:\C:\…".
export const CACHE = join(dirname(fileURLToPath(import.meta.url)), "node_modules", ".cache", "copibus-voix");

/** Reads a (GNU/ustar) tar archive into its regular files. */
export function untar(buf: Uint8Array): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const text = (from: number, len: number) => new TextDecoder().decode(buf.subarray(from, from + len)).replace(/\0.*$/s, "");
  let at = 0;
  let longName: string | null = null;
  while (at + 512 <= buf.length) {
    const name = text(at, 100);
    if (name === "") break;
    const size = parseInt(text(at + 124, 12).trim() || "0", 8);
    const type = text(at + 156, 1);
    const prefix = text(at + 345, 155);
    const body = buf.subarray(at + 512, at + 512 + size);
    if (type === "L") longName = new TextDecoder().decode(body).replace(/\0.*$/s, "");
    else {
      const full = longName ?? (prefix ? `${prefix}/${name}` : name);
      longName = null;
      if (type === "0" || type === "") files.set(full, body);
    }
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** Downloads an archive (tar.bz2) and unpacks it in memory; throws on a bad checksum. */
export async function fetchPinned(url: string, sha256: string): Promise<Map<string, Uint8Array>> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`copibus-voix: download failed (${res.status}) ${url}`);
  const packed = new Uint8Array(await res.arrayBuffer());
  const sum = createHash("sha256").update(packed).digest("hex");
  if (sum !== sha256) throw new Error(`copibus-voix: checksum mismatch ${url}`);
  const Bunzip = require("seek-bzip") as { decode: (input: Uint8Array) => Uint8Array };
  return untar(new Uint8Array(Bunzip.decode(packed)));
}

/** Downloads (once) and unpacks the pinned models; fails the build on a bad checksum. */
export async function ensureVoiceModels(log: (line: string) => void = () => {}): Promise<void> {
  for (const m of VOICE_MODELS) {
    const dir = join(CACHE, m.sha256.slice(0, 12));
    if (existsSync(join(dir, `${m.model}.onnx`))) continue;
    log(`copibus-voix: downloading ${m.model}`);
    const files = await fetchPinned(m.url, m.sha256);
    mkdirSync(dir, { recursive: true });
    for (const suffix of [".onnx", ".onnx.json"]) {
      const entry = [...files].find(([path]) => path.endsWith(`/${m.model}${suffix}`));
      if (!entry) throw new Error(`copibus-voix: ${m.model}${suffix} missing from the archive`);
      writeFileSync(join(dir, `${m.model}${suffix}`), entry[1]);
    }
    const card = [...files].find(([path]) => path.endsWith("/MODEL_CARD"));
    if (card) writeFileSync(join(dir, `${m.model}.MODEL_CARD.txt`), card[1]);
  }
}

interface PackedFile {
  filename: string;
  start: number;
  end: number;
}

/**
 * The phonemizer ships espeak-ng data for every language (18 MB). Ève only
 * speaks French: keep every shared file and the French dictionary (under 1 MB),
 * and rewrite the loader's file table to match.
 */
export function trimPhonemizer(js: string, data: Uint8Array, keepDict = "fr_dict"): { js: string; data: Uint8Array } {
  const marker = "loadPackage(";
  const at = js.indexOf(`${marker}{`);
  if (at < 0) throw new Error("copibus-voix: phonemizer loader not found");
  const start = at + marker.length;
  // The table is plain JSON: find where it ends by parsing growing prefixes is slow, so count braces.
  let depth = 0;
  let end = start;
  for (; end < js.length; end++) {
    const c = js[end];
    if (c === "{") depth++;
    else if (c === "}" && --depth === 0) break;
  }
  const meta = JSON.parse(js.slice(start, end + 1)) as { files: PackedFile[]; remote_package_size: number };
  const kept = meta.files.filter((f) => !f.filename.endsWith("_dict") || f.filename.endsWith(`/${keepDict}`));
  const size = kept.reduce((n, f) => n + f.end - f.start, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  const files = kept.map((f) => {
    out.set(data.subarray(f.start, f.end), offset);
    const moved = { ...f, start: offset, end: offset + f.end - f.start };
    offset = moved.end;
    return moved;
  });
  const table = JSON.stringify({ ...meta, files, remote_package_size: size });
  return { js: js.slice(0, start) + table + js.slice(end + 1), data: out };
}

/** The phonemizer as an ES module (it is a plain script with a CommonJS tail). */
export function phonemizerModule(): string {
  const build = join(pkgDir("@diffusionstudio/piper-wasm"), "build");
  const { js } = trimPhonemizer(readFileSync(join(build, "piper_phonemize.js"), "utf8"), new Uint8Array(0).subarray(0, 0), "fr_dict");
  return `var module = undefined, exports = undefined, define = undefined;\n${js}\nexport default createPiperPhonemize;\n`;
}

/** Every file served under /voix/<version>/, by name. */
export function voiceFiles(): Record<string, Uint8Array> {
  const build = join(pkgDir("@diffusionstudio/piper-wasm"), "build");
  const ort = join(pkgDir("onnxruntime-web"), "dist");
  const phon = trimPhonemizer(readFileSync(join(build, "piper_phonemize.js"), "utf8"), readFileSync(join(build, "piper_phonemize.data")));
  const files: Record<string, Uint8Array> = {
    "ort-wasm-simd-threaded.wasm": readFileSync(join(ort, "ort-wasm-simd-threaded.wasm")),
    "piper_phonemize.wasm": readFileSync(join(build, "piper_phonemize.wasm")),
    "piper_phonemize.data": phon.data,
    "LICENCES.txt": new TextEncoder().encode(LICENCES),
  };
  for (const m of VOICE_MODELS) {
    const dir = join(CACHE, m.sha256.slice(0, 12));
    files[`${m.model}.onnx`] = readFileSync(join(dir, `${m.model}.onnx`));
    files[`${m.model}.onnx.json`] = readFileSync(join(dir, `${m.model}.onnx.json`));
    const card = join(dir, `${m.model}.MODEL_CARD.txt`);
    if (existsSync(card)) files[`${m.model}.MODEL_CARD.txt`] = readFileSync(card);
  }
  const base = voiceBase();
  return Object.fromEntries(Object.entries(files).map(([name, body]) => [`${base}/${name}`, body]));
}

const LICENCES = `Voix d'Ève sur le téléphone (Piper), fichiers servis tels quels.

- Moteur ONNX Runtime Web (onnxruntime-web) : licence MIT, Microsoft.
- Phonétiseur piper-phonemize compilé en WebAssembly (@diffusionstudio/piper-wasm, MIT),
  qui contient espeak-ng (GPL-3.0-or-later) et ses données : https://github.com/espeak-ng/espeak-ng
  Source du module : https://github.com/diffusion-studio/piper-wasm
- Voix « Siwis » (fr_FR-siwis-medium) : modèle Piper (https://github.com/rhasspy/piper, MIT),
  entraîné sur le corpus SIWIS (University of Edinburgh), licence CC BY 4.0.
- Voix « Jessica » (fr_FR-upmc-medium, locutrice 0) : modèle Piper entraîné sur les corpus UPMC
  de MaryTTS (https://github.com/marytts/upmc-pierre-data), licence CC BY-SA 4.0.
- Archives republiées par le projet sherpa-onnx (k2-fsa, Apache-2.0).
`;
