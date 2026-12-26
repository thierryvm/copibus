/**
 * Ève's ears in their own thread, so the screen never freezes. Every binary
 * comes from the page, read from the phone's cache: nothing is fetched or
 * sent here, the driver's voice never leaves the phone.
 */
import * as ort from "onnxruntime-web/wasm";
import { createEars, type Ears } from "./earsModel.ts";
import type { EarsRequest, EarsResponse } from "./earsProtocol.ts";

let ears: Ears | null = null;

const post = (msg: EarsResponse) => (self as unknown as Worker).postMessage(msg);

self.onmessage = async (event: MessageEvent<EarsRequest>) => {
  const msg = event.data;
  try {
    if (msg.type === "load") {
      ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which the app does not have
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmBinary = msg.ortWasm;
      const bytes = (b: ArrayBuffer) => new Uint8Array(b);
      ears = await createEars(ort, { encoder: bytes(msg.encoder), decoder: bytes(msg.decoder), joiner: bytes(msg.joiner), tokens: msg.tokens });
      post({ type: "ok", id: msg.id });
    } else {
      if (!ears) throw new Error("not loaded");
      post({ type: "text", id: msg.id, text: await ears.hear(msg.pcm) });
    }
  } catch (error) {
    post({ type: "error", id: msg.id, reason: error instanceof Error ? error.message : "unknown" });
  }
};
