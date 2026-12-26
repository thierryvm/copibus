/**
 * Sound → the 80 mel bands per 10 ms the speech recogniser was trained on
 * (Kaldi "fbank", same settings as sherpa-onnx): any other recipe and the
 * model hears noise.
 */
export const EARS_RATE = 16_000;
export const MEL_BANDS = 80;
const WINDOW = 400; // 25 ms
const SHIFT = 160; // 10 ms
const FFT = 512;
const LOW_HZ = 20;
const HIGH_HZ = EARS_RATE / 2 - 400;
const PREEMPHASIS = 0.97;
const FLOOR = 1.1920929e-7;

const mel = (hz: number): number => 1127 * Math.log(1 + hz / 700);

const POVEY = Float64Array.from({ length: WINDOW }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1))) ** 0.85);

interface Band {
  readonly from: number;
  readonly weights: Float64Array;
}

const BANDS: readonly Band[] = (() => {
  const low = mel(LOW_HZ);
  const step = (mel(HIGH_HZ) - low) / (MEL_BANDS + 1);
  return Array.from({ length: MEL_BANDS }, (_, b) => {
    const left = low + b * step;
    const weights: number[] = [];
    let from = 0;
    for (let bin = 0; bin < FFT / 2; bin++) {
      const m = mel((bin * EARS_RATE) / FFT);
      if (m <= left || m >= left + 2 * step) continue;
      if (weights.length === 0) from = bin;
      weights.push(m <= left + step ? (m - left) / step : (left + 2 * step - m) / step);
    }
    return { from, weights: Float64Array.from(weights) };
  });
})();

/** In-place radix-2 FFT. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j] as number, re[i] as number];
      [im[i], im[j]] = [im[j] as number, im[i] as number];
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos((-2 * Math.PI * k) / size);
      const wi = Math.sin((-2 * Math.PI * k) / size);
      for (let a = k; a < n; a += size) {
        const b = a + half;
        const br = re[b] as number;
        const bi = im[b] as number;
        const tr = br * wr - bi * wi;
        const ti = br * wi + bi * wr;
        re[b] = (re[a] as number) - tr;
        im[b] = (im[a] as number) - ti;
        re[a] = (re[a] as number) + tr;
        im[a] = (im[a] as number) + ti;
      }
    }
  }
}

/** How many 10 ms frames this many samples make. */
export const frameCount = (samples: number): number => Math.floor((samples + SHIFT / 2) / SHIFT);

/** Log mel energies, frame after frame (frameCount × MEL_BANDS), of a 16 kHz mono sound. */
export function fbank(pcm: Float32Array): Float32Array {
  const frames = pcm.length === 0 ? 0 : frameCount(pcm.length);
  const out = new Float32Array(frames * MEL_BANDS);
  const re = new Float64Array(FFT);
  const im = new Float64Array(FFT);
  const last = pcm.length - 1;
  // Frames are centred: the edges mirror the sound.
  const at = (i: number): number => {
    let k = i;
    while (k < 0 || k > last) k = k < 0 ? -k - 1 : 2 * last + 1 - k;
    return pcm[k] as number;
  };
  for (let f = 0; f < frames; f++) {
    const start = f * SHIFT + SHIFT / 2 - WINDOW / 2;
    re.fill(0);
    im.fill(0);
    let mean = 0;
    for (let i = 0; i < WINDOW; i++) mean += re[i] = at(start + i);
    mean /= WINDOW;
    let before = (re[0] as number) - mean;
    for (let i = 0; i < WINDOW; i++) {
      const x = (re[i] as number) - mean;
      re[i] = (x - PREEMPHASIS * before) * (POVEY[i] as number);
      before = x;
    }
    fft(re, im);
    BANDS.forEach((band, b) => {
      let sum = 0;
      band.weights.forEach((w, k) => {
        const bin = band.from + k;
        sum += w * ((re[bin] as number) ** 2 + (im[bin] as number) ** 2);
      });
      out[f * MEL_BANDS + b] = Math.log(Math.max(sum, FLOOR));
    });
  }
  return out;
}
