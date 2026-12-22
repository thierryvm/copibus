import { afterEach, describe, expect, it, vi } from "vitest";
import { boostClip, louder, speechLevel } from "./loudness.ts";
import { VOICE_LOUDNESS_KEY, readLoudness, writeVoiceChoice } from "./settings.ts";

const RATE = 24_000;
const db = (level: number) => 20 * Math.log10(level);
const peak = (pcm: Float32Array) => pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

/** One second of a 200 Hz voice-like tone, a pause, then a sharper syllable. */
function speech(level: number, burst = level): Float32Array {
  return Float32Array.from({ length: RATE * 3 }, (_, i) => {
    const t = i / RATE;
    const amp = t < 1 ? level : t < 1.5 ? 0 : t < 1.6 ? burst : level;
    return amp * Math.sin(2 * Math.PI * 200 * t);
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("louder", () => {
  it("leaves the clip untouched at normal volume, and silence at any", () => {
    const clip = speech(0.1);
    expect(louder(clip, RATE, "normal")).toBe(clip);
    const silence = new Float32Array(RATE);
    expect(louder(silence, RATE, "tres-fort")).toBe(silence);
  });

  it("brings the speech to the level asked, whichever voice it came from", () => {
    for (const from of [0.1, 0.14, 0.2]) {
      expect(db(speechLevel(louder(speech(from), RATE, "fort"), RATE))).toBeCloseTo(-14, 0);
      expect(db(speechLevel(louder(speech(from), RATE, "tres-fort"), RATE))).toBeCloseTo(-11, 0);
    }
  });

  it("never saturates, even on a sharp syllable", () => {
    const out = louder(speech(0.14, 0.95), RATE, "tres-fort");
    expect(peak(out)).toBeLessThanOrEqual(0.86);
    expect(speechLevel(out, RATE)).toBeGreaterThan(speechLevel(speech(0.14, 0.95), RATE));
  });

  it("never makes a clip quieter", () => {
    const loud = speech(0.6);
    expect(louder(loud, RATE, "fort")).toBe(loud);
  });
});

describe("boostClip", () => {
  const clip = new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" });

  it("gives a louder WAV clip", async () => {
    const out = await boostClip(clip, "fort", async () => speech(0.1));
    expect(out.type).toBe("audio/wav");
    expect(out.size).toBe(44 + RATE * 3 * 2);
  });

  it("plays the clip as it came when it cannot be read, or not in time", async () => {
    expect(await boostClip(clip, "fort", () => Promise.reject(new Error("no decoder")))).toBe(clip);
    vi.useFakeTimers();
    try {
      const slow = boostClip(clip, "fort", () => new Promise(() => {}));
      await vi.advanceTimersByTimeAsync(1_100);
      expect(await slow).toBe(clip);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Ève's volume", () => {
  it("is found again at the next launch", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    });
    expect(readLoudness()).toBe("normal");
    writeVoiceChoice(VOICE_LOUDNESS_KEY, "tres-fort");
    expect(readLoudness()).toBe("tres-fort");
    kept.set(VOICE_LOUDNESS_KEY, "inconnu");
    expect(readLoudness()).toBe("normal");
    writeVoiceChoice(VOICE_LOUDNESS_KEY, "");
    expect(readLoudness()).toBe("normal");
  });
});
