/** Runs the app's own recogniser and question matcher on the clips written by measure_questions.py. */
import { readFileSync } from "node:fs";
import * as ort from "../../apps/app/node_modules/onnxruntime-web/dist/ort.wasm.min.mjs";
import { createEars } from "../../apps/app/src/earsModel.ts";
import { questionOf } from "../../packages/core/src/eveQuestion.ts";

const [model, clips] = process.argv.slice(2);
const file = (name: string) => new Uint8Array(readFileSync(`${model}/${name}`));
ort.env.wasm.numThreads = 1;
const ears = await createEars(ort, { encoder: file("encoder.onnx"), decoder: file("decoder.onnx"), joiner: file("joiner.onnx"), tokens: readFileSync(`${model}/tokens.txt`, "utf8") });

const tally: Record<string, Record<string, number>> = {};
for (const [name, snr, text, want] of JSON.parse(readFileSync(`${clips}/clips.json`, "utf8")) as [string, number | null, string, string | null][]) {
  const heard = await ears.hear(new Float32Array(Uint8Array.from(readFileSync(`${clips}/${name}`)).buffer));
  const got = questionOf(heard);
  const result = want ? (got === want ? "right" : got ? "wrong" : "unsure") : got ? "off topic answered" : "off topic refused";
  const row = (tally[String(snr)] ??= {});
  row[result] = (row[result] ?? 0) + 1;
  if (got !== want) console.log(`${snr} ${text} -> ${heard} -> ${got}`);
}
console.log(tally);
