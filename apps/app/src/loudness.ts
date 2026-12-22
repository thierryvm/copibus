/**
 * Ève's own volume, kept on the phone from one launch to the next.
 *
 * A web page can neither read nor set the iPhone's volume, and an audio
 * element's `volume` is stuck at 1 there. So a louder Ève is made louder in the
 * clip itself: its speech is brought to a target level, and a limiter holds the
 * peaks so nothing saturates. "normal" plays the clip untouched. The phone's
 * own voice (speechSynthesis) already speaks at its maximum: no boost there.
 */
import { pcmToWav } from "./piperVoice.ts";
import type { Loudness } from "./settings.ts";

/** Speech level aimed at, in dB below full scale. Charline comes at about -20, Jessica at about -16. */
const TARGET_DB: Readonly<Record<Exclude<Loudness, "normal">, number>> = { fort: -14, "tres-fort": -11 };
/** Never more than this, whatever the clip: it would only raise its noise. */
const MAX_GAIN = 4;
/** Highest peak after the boost, with room for what the speaker rebuilds between two samples. */
const CEILING = 0.85;
/** Quieter blocks are pauses: they do not count in the level of the speech. */
const PAUSE_RMS = 0.01;
const BLOCK_S = 0.005;
/** How long the limiter takes to let go after a peak. */
const RELEASE_S = 0.08;
/** Azure's clips are 24 kHz; Piper's 22.05 kHz fit in it. */
const SAMPLE_RATE = 24_000;
/** Past this the clip is played as it came: a quieter line beats a late one. */
const BOOST_TIMEOUT_MS = 1_000;

function rms(pcm: Float32Array, from: number, to: number): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += (pcm[i] ?? 0) ** 2;
  return Math.sqrt(sum / Math.max(1, to - from));
}

/** Level of the speech itself, its pauses left out (0 for silence). */
export function speechLevel(pcm: Float32Array, sampleRate: number): number {
  const size = Math.max(1, Math.round(sampleRate * 0.05));
  let sum = 0;
  let blocks = 0;
  for (let at = 0; at < pcm.length; at += size) {
    const level = rms(pcm, at, Math.min(pcm.length, at + size));
    if (level < PAUSE_RMS) continue;
    sum += level ** 2;
    blocks++;
  }
  return blocks === 0 ? 0 : Math.sqrt(sum / blocks);
}

/** The clip brought to the level asked, its peaks held under full scale. Never quieter than it came. */
export function louder(pcm: Float32Array, sampleRate: number, loudness: Loudness): Float32Array {
  const level = speechLevel(pcm, sampleRate);
  if (loudness === "normal" || level === 0) return pcm;
  const gain = Math.min(MAX_GAIN, Math.max(1, 10 ** (TARGET_DB[loudness] / 20) / level));
  if (gain === 1) return pcm;

  // The gain each block can take without passing the ceiling, its neighbours
  // included so the gain is already down when the peak comes.
  const size = Math.max(1, Math.round(sampleRate * BLOCK_S));
  const count = Math.ceil(pcm.length / size);
  const peaks = new Float32Array(count);
  for (let i = 0; i < pcm.length; i++) {
    const b = Math.floor(i / size);
    peaks[b] = Math.max(peaks[b] ?? 0, Math.abs(pcm[i] ?? 0));
  }
  const gains = new Float32Array(count);
  const release = 1 - Math.exp(-BLOCK_S / RELEASE_S);
  let held = gain;
  for (let b = 0; b < count; b++) {
    const peak = Math.max(peaks[b - 1] ?? 0, peaks[b] ?? 0, peaks[b + 1] ?? 0);
    const allowed = peak * gain > CEILING ? CEILING / peak : gain;
    held = Math.min(allowed, held + (gain - held) * release);
    gains[b] = held;
  }

  // From one block's gain to the next in a straight line: no click. Both ends
  // of the line are safe for this block, as each counted its neighbours.
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const b = Math.floor(i / size);
    const here = gains[b] ?? gain;
    const next = gains[b + 1] ?? here;
    out[i] = (pcm[i] ?? 0) * (here + ((next - here) * (i - b * size)) / size);
  }
  return out;
}

/** Decodes an MP3 or WAV clip to mono samples, with no sound output opened (safe outside a tap on iOS). */
async function decode(clip: Blob): Promise<Float32Array> {
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await ctx.decodeAudioData(await clip.arrayBuffer());
  return audio.getChannelData(0);
}

/** The clip at the volume asked; any trouble gives it back as it came, so Ève is never silenced by this. */
export async function boostClip(clip: Blob, loudness: Loudness, read: (clip: Blob) => Promise<Float32Array> = decode): Promise<Blob> {
  if (loudness === "normal") return clip;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Blob>((resolve) => {
    timer = setTimeout(() => resolve(clip), BOOST_TIMEOUT_MS);
  });
  const boosted = async () => pcmToWav(louder(await read(clip), SAMPLE_RATE, loudness), SAMPLE_RATE);
  try {
    return await Promise.race([boosted(), late]);
  } catch {
    return clip;
  } finally {
    clearTimeout(timer);
  }
}
