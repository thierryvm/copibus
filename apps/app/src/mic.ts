/**
 * One question through the phone's microphone. It opens on the driver's tap
 * and closes before Ève answers: an open microphone makes an iPhone play
 * everything quieter. The sound stays in memory and is never kept.
 */
import { EARS_RATE } from "./earsFbank.ts";
import { TICK_MS, speechEnd } from "./speechEnd.ts";

export interface Recording {
  /** The question, at 16 kHz; null when nothing was said or it was cancelled. */
  readonly sound: Promise<Float32Array | null>;
  /** The driver says he has finished. */
  stop(): void;
  /** Closes the microphone and forgets the sound. */
  cancel(): void;
}

/** A quiet voice brought to a normal level; silence stays silence. */
export function evenOut(pcm: Float32Array): Float32Array {
  let peak = 0;
  for (const s of pcm) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0.001 ? Math.min(20, 0.7 / peak) : 1;
  return pcm.map((s) => s * gain);
}

async function decode(blob: Blob): Promise<Float32Array> {
  // An offline context at this rate also resamples.
  const audio = await new OfflineAudioContext(1, 1, EARS_RATE).decodeAudioData(await blob.arrayBuffer());
  return evenOut(audio.getChannelData(0));
}

/** Opens the microphone. Call it inside a tap; it throws when the driver or the phone refuses. */
export async function record(): Promise<Recording> {
  // Created before any wait: iOS only starts it inside the tap.
  const context = new AudioContext();
  void context.resume();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    void context.close();
    throw error;
  }
  const meter = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(meter);
  const wave = new Float32Array(meter.fftSize);
  const recorder = new MediaRecorder(stream);
  const parts: Blob[] = [];
  let keep = true;

  const finish = () => {
    clearInterval(timer);
    if (recorder.state !== "inactive") recorder.stop();
  };
  const heard = speechEnd();
  const timer = setInterval(() => {
    // Asleep, the meter reads silence: the driver then ends with a tap, or the time limit does.
    meter.getFloatTimeDomainData(wave);
    const state = heard(Math.sqrt(wave.reduce((sum, s) => sum + s * s, 0) / wave.length));
    if (state === "listening") return;
    if (state === "nothing" && context.state === "running") keep = false;
    finish();
  }, TICK_MS);

  const sound = new Promise<Float32Array | null>((resolve, reject) => {
    recorder.ondataavailable = (e) => parts.push(e.data);
    recorder.onstop = () => {
      clearInterval(timer);
      for (const track of stream.getTracks()) track.stop();
      void context.close();
      if (keep) decode(new Blob(parts, { type: recorder.mimeType })).then(resolve, reject);
      else resolve(null);
    };
  });
  recorder.start();
  return {
    sound,
    stop: finish,
    cancel: () => {
      keep = false;
      finish();
    },
  };
}
