/**
 * The French speech recogniser (Kroko, a streaming zipformer transducer) run
 * with ONNX Runtime: sound → words. Three networks: the encoder listens to
 * 1.4 s at a time and hands its memory to the next piece, the decoder knows
 * the last two word pieces, the joiner picks the next one.
 */
import type * as Ort from "onnxruntime-web/wasm";
import { EARS_RATE, MEL_BANDS, fbank, frameCount } from "./earsFbank.ts";

/** Frames the encoder reads at once, and how far it then moves (from the model's own metadata). */
const CHUNK = 141;
const STEP = 128;
/** Word pieces the decoder looks back at. */
const CONTEXT = 2;
const BLANK = 0;
/** A sound stuck on one frame would never end. */
const MAX_PER_FRAME = 3;
/** Silence added at the end so the last word is heard whole. */
const TAIL_S = 1;

type OrtApi = Pick<typeof Ort, "InferenceSession" | "Tensor">;
type Tensors = Record<string, Ort.Tensor>;

export interface EarsFiles {
  readonly encoder: Uint8Array;
  readonly decoder: Uint8Array;
  readonly joiner: Uint8Array;
  readonly tokens: string;
}

export interface Ears {
  hear(pcm: Float32Array): Promise<string>;
  release(): Promise<void>;
}

/** tokens.txt: one word piece and its number per line. */
export function readTokens(text: string): string[] {
  const pieces: string[] = [];
  for (const line of text.split("\n")) {
    const cut = line.lastIndexOf(" ");
    if (cut > 0) pieces[Number(line.slice(cut + 1))] = line.slice(0, cut);
  }
  return pieces;
}

/** Word pieces to a sentence: "▁" starts a word, "<unk>" and the like are not said. */
export function joinPieces(ids: readonly number[], pieces: readonly string[]): string {
  return ids
    .map((id) => pieces[id] ?? "")
    .filter((p) => !/^<.*>$/.test(p))
    .join("")
    .replaceAll("▁", " ")
    .trim();
}

function output(out: Tensors, name: string): Ort.Tensor {
  const t = out[name];
  if (!t) throw new Error(`output ${name}`);
  return t;
}

const argmax = (row: Float32Array): number => {
  let best = 0;
  for (let i = 1; i < row.length; i++) if ((row[i] as number) > (row[best] as number)) best = i;
  return best;
};

export async function createEars(ort: OrtApi, files: EarsFiles): Promise<Ears> {
  const open = (model: Uint8Array) => ort.InferenceSession.create(model, { executionProviders: ["wasm"] });
  const encoder = await open(files.encoder);
  const decoder = await open(files.decoder);
  const joiner = await open(files.joiner);
  const pieces = readTokens(files.tokens);

  /** The encoder's memory before it has heard anything: zeros, in the shapes the model declares. */
  const silence = (): Tensors => {
    const states: Tensors = {};
    for (const input of encoder.inputMetadata) {
      if (input.name === "x" || !input.isTensor) continue;
      const dims = input.shape.map((d) => (typeof d === "number" ? d : 1));
      const size = dims.reduce((a, b) => a * b, 1);
      states[input.name] = input.type === "int64" ? new ort.Tensor("int64", new BigInt64Array(size), dims) : new ort.Tensor("float32", new Float32Array(size), dims);
    }
    return states;
  };

  const context = async (ids: readonly number[]): Promise<Ort.Tensor> => {
    const y = new ort.Tensor("int64", BigInt64Array.from(ids.slice(-CONTEXT), BigInt), [1, CONTEXT]);
    return output(await decoder.run({ y }), "decoder_out");
  };

  return {
    async hear(pcm) {
      // Whole pieces only: silence fills the last one.
      const wanted = frameCount(pcm.length + TAIL_S * EARS_RATE);
      const chunks = Math.max(1, Math.ceil((wanted - CHUNK) / STEP) + 1);
      const padded = new Float32Array((CHUNK + (chunks - 1) * STEP) * (EARS_RATE / 100));
      padded.set(pcm);
      const features = fbank(padded);
      const ids: number[] = Array<number>(CONTEXT).fill(BLANK);
      let states = silence();
      let said = await context(ids);
      for (let c = 0; c < chunks; c++) {
        const from = c * STEP * MEL_BANDS;
        const x = new ort.Tensor("float32", features.slice(from, from + CHUNK * MEL_BANDS), [1, CHUNK, MEL_BANDS]);
        const out: Tensors = await encoder.run({ x, ...states });
        states = Object.fromEntries(Object.keys(states).map((name) => [name, output(out, `new_${name}`)]));
        const heard = output(out, "encoder_out");
        const [, frames = 0, width = 0] = heard.dims;
        const data = heard.data as Float32Array;
        for (let f = 0; f < frames; f++) {
          const encoder_out = new ort.Tensor("float32", data.slice(f * width, (f + 1) * width), [1, width]);
          for (let n = 0; n < MAX_PER_FRAME; n++) {
            const best = argmax(output(await joiner.run({ encoder_out, decoder_out: said }), "logit").data as Float32Array);
            if (best === BLANK) break;
            ids.push(best);
            said = await context(ids);
          }
        }
      }
      return joinPieces(ids.slice(CONTEXT), pieces);
    },
    async release() {
      await Promise.all([encoder.release(), decoder.release(), joiner.release()]);
    },
  };
}
