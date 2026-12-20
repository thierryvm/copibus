/**
 * Piper on the phone, in its own thread so the map never stutters: text →
 * phonemes (espeak-ng, WebAssembly) → speech (VITS model, ONNX Runtime).
 * Every binary comes from the page as an ArrayBuffer, read from its own cache:
 * nothing is fetched here, so it works the same offline.
 */
import * as ort from "onnxruntime-web/wasm";
import createPiperPhonemize from "virtual:piper-phonemize";

import type { PiperRequest, PiperResponse } from "./piperProtocol.ts";

interface ModelConfig {
  audio: { sample_rate: number };
  espeak: { voice: string };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  speaker_id_map?: Record<string, number>;
}

interface Engine {
  phonemizerWasm: ArrayBuffer;
  phonemizerData: ArrayBuffer;
}

let engine: Engine | null = null;
const sessions = new Map<string, { session: ort.InferenceSession; config: ModelConfig }>();

const post = (msg: PiperResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);

/** One phonemizer run per sentence: the program is a command-line tool, so it is started afresh each time (milliseconds, all in memory). */
function phonemize(text: string, voice: string): Promise<number[]> {
  const e = engine;
  if (!e) return Promise.reject(new Error("engine"));
  return new Promise((resolve, reject) => {
    let done = false;
    createPiperPhonemize({
      wasmBinary: e.phonemizerWasm,
      getPreloadedPackage: () => e.phonemizerData,
      print: (line: string) => {
        if (done) return;
        try {
          const ids = (JSON.parse(line) as { phoneme_ids?: number[] }).phoneme_ids;
          if (!ids) return;
          done = true;
          resolve(ids);
        } catch {
          // Not the JSON line: ignore.
        }
      },
      printErr: () => {},
      locateFile: (name: string) => name,
    })
      .then((mod: { callMain: (args: string[]) => void }) => {
        mod.callMain(["-l", voice, "--input", JSON.stringify([{ text }]), "--espeak_data", "/espeak-ng-data"]);
        if (!done) reject(new Error("phonemize"));
      })
      .catch(reject);
  });
}

async function speak(model: string, text: string, speaker: number | null, lengthScale: number): Promise<{ pcm: Float32Array; sampleRate: number }> {
  const s = sessions.get(model);
  if (!s) throw new Error("model");
  const ids = await phonemize(text, s.config.espeak.voice);
  const inf = s.config.inference;
  const feeds: Record<string, ort.Tensor> = {
    input: new ort.Tensor("int64", BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
    input_lengths: new ort.Tensor("int64", BigInt64Array.from([BigInt(ids.length)]), [1]),
    scales: new ort.Tensor("float32", Float32Array.from([inf.noise_scale, inf.length_scale * lengthScale, inf.noise_w]), [3]),
  };
  if (s.config.speaker_id_map && Object.keys(s.config.speaker_id_map).length > 0) {
    feeds.sid = new ort.Tensor("int64", BigInt64Array.from([BigInt(speaker ?? 0)]), [1]);
  }
  const out = await s.session.run(feeds);
  const first = out.output ?? Object.values(out)[0];
  if (!first) throw new Error("output");
  return { pcm: Float32Array.from(first.data as Float32Array), sampleRate: s.config.audio.sample_rate };
}

self.onmessage = async (event: MessageEvent<PiperRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "engine") {
      ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which the app does not have
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmBinary = msg.ortWasm;
      engine = { phonemizerWasm: msg.phonemizerWasm, phonemizerData: msg.phonemizerData };
      post({ type: "ok", id: msg.id });
    } else if (msg.type === "model") {
      if (!sessions.has(msg.model)) {
        // One model at a time: two would not fit in a phone's memory.
        for (const [name, s] of sessions) {
          sessions.delete(name);
          void s.session.release().catch(() => {});
        }
        const session = await ort.InferenceSession.create(new Uint8Array(msg.onnx), { executionProviders: ["wasm"] });
        sessions.set(msg.model, { session, config: JSON.parse(msg.config) as ModelConfig });
      }
      post({ type: "ok", id: msg.id });
    } else {
      const { pcm, sampleRate } = await speak(msg.model, msg.text, msg.speaker, msg.lengthScale);
      post({ type: "audio", id: msg.id, pcm, sampleRate }, [pcm.buffer]);
    }
  } catch (error) {
    post({ type: "error", id: msg.id, reason: error instanceof Error ? error.message : "unknown" });
  }
};
