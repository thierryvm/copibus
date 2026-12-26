# Spike: understanding spoken questions on the device

Compares two French speech recognisers that can run on the phone (WebAssembly), on short questions a driver would ask Ève, with synthetic voices and bus noise.

Download and unpack these archives from the `asr-models` and `tts-models` releases of [k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx/releases) into `data/raw/asr/`:

- `sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06`
- `sherpa-onnx-nemo-fast-conformer-ctc-en-de-es-fr-14288-int8`
- `vits-piper-fr_FR-siwis-medium`, `vits-piper-fr_FR-tom-medium`, `vits-piper-fr_FR-upmc-medium`

```sh
pip install "sherpa-onnx==1.13.8" scipy numpy   # 2.x no longer reads the Piper voices by itself
python -I spikes/voix-question/measure_questions.py data/raw/asr
```

The recogniser as the app runs it (`apps/app/src/earsModel.ts`), on the same clips:

```sh
mkdir -p data/raw/asr/clips
python -I spikes/voix-question/measure_questions.py data/raw/asr data/raw/asr/clips
node spikes/voix-question/measure_app.mts data/raw/asr/sherpa-onnx-streaming-zipformer-fr-kroko-2025-08-06 data/raw/asr/clips
```

Result and decision: `docs/adr/0019-parler-a-eve.md`.
