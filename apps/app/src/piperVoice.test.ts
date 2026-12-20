import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PIPER, ENGINE_MB, PIPER_VOICES, pcmToWav, piperClip, piperDownloadMb, piperReady, piperVoiceOf } from "./piperVoice.ts";

class FakeStorage {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

afterEach(() => vi.unstubAllGlobals());

describe("Piper voices", () => {
  it("offers only women's voices, Siwis first (Ève is a woman)", () => {
    expect(DEFAULT_PIPER.name).toBe("Siwis");
    expect(PIPER_VOICES.map((v) => v.name)).toEqual(["Siwis", "Jessica"]);
    expect(piperVoiceOf("piper:jessica")?.speaker).toBe(0);
    expect(piperVoiceOf("piper:pierre")).toBeNull();
    expect(piperVoiceOf(null)).toBeNull();
  });

  it("counts the engine once in the download size", () => {
    const storage = new FakeStorage();
    vi.stubGlobal("localStorage", storage);
    expect(piperDownloadMb(DEFAULT_PIPER)).toBe(DEFAULT_PIPER.sizeMb + ENGINE_MB);
    storage.setItem(`copibus.voice.piper.${DEFAULT_PIPER.model}`, `/${__VOICE_BASE__}`);
    expect(piperReady(DEFAULT_PIPER)).toBe(true);
    const jessica = piperVoiceOf("piper:jessica");
    expect(jessica && piperDownloadMb(jessica)).toBe(jessica?.sizeMb);
  });

  it("says nothing (phone voice) when the voice is not downloaded", async () => {
    vi.stubGlobal("localStorage", new FakeStorage());
    expect(await piperClip("Bonjour", DEFAULT_PIPER)).toBeNull();
  });
});

describe("pcmToWav", () => {
  it("writes a 16-bit mono WAV with clipped samples", async () => {
    const wav = pcmToWav(Float32Array.from([0, 1, -1, 2, -2, 0.5]), 22_050);
    expect(wav.type).toBe("audio/wav");
    const v = new DataView(await wav.arrayBuffer());
    expect(wav.size).toBe(44 + 6 * 2);
    expect(v.getUint32(24, true)).toBe(22_050);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint16(34, true)).toBe(16);
    const samples = [0, 1, 2, 3, 4, 5].map((i) => v.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 32767, -32768, 32767, -32768, 16383]);
  });
});
