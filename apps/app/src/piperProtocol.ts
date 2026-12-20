/** Messages between the page and the Piper worker (piperWorker.ts). */
export type PiperRequest =
  | { type: "engine"; id: number; ortWasm: ArrayBuffer; phonemizerWasm: ArrayBuffer; phonemizerData: ArrayBuffer }
  | { type: "model"; id: number; model: string; onnx: ArrayBuffer; config: string }
  | { type: "speak"; id: number; model: string; text: string; speaker: number | null; lengthScale: number };

export type PiperResponse =
  | { type: "ok"; id: number }
  | { type: "audio"; id: number; pcm: Float32Array; sampleRate: number }
  | { type: "error"; id: number; reason: string };
