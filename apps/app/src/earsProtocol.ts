/** Messages between the page and the speech recogniser's worker (earsWorker.ts). */
export type EarsRequest =
  | { type: "load"; id: number; ortWasm: ArrayBuffer; encoder: ArrayBuffer; decoder: ArrayBuffer; joiner: ArrayBuffer; tokens: string }
  | { type: "hear"; id: number; pcm: Float32Array };

export type EarsResponse = { type: "ok"; id: number } | { type: "text"; id: number; text: string } | { type: "error"; id: number; reason: string };
