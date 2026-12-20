import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cloudSay, cloudVoiceLabel, cloudVoiceName, hushCloud, resetCloudVoice } from "./cloudVoice.ts";

// Silent fakes only: no real audio element ever plays in these tests.
class FakeAudio {
  static played: string[] = [];
  static failPlay = false;
  src = "";
  playbackRate = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  play(): Promise<void> {
    FakeAudio.played.push(this.src);
    if (FakeAudio.failPlay) return Promise.reject(new Error("blocked"));
    // A real element ends well after play() has resolved.
    setTimeout(() => this.onended?.(), 0);
    return Promise.resolve();
  }
  pause(): void {}
  removeAttribute(): void {
    this.src = "";
  }
}

function line() {
  return { rate: 1, onStart: vi.fn(), onDone: vi.fn(), fallback: vi.fn() };
}

const flush = () => new Promise((r) => setTimeout(r, 5));

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  FakeAudio.played = [];
  FakeAudio.failPlay = false;
  fetchMock = vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" })));
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("fetch", fetchMock);
  let n = 0;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: () => {} }));
  resetCloudVoice();
});

afterEach(() => {
  resetCloudVoice();
  vi.unstubAllGlobals();
});

describe("cloudVoiceName", () => {
  it("treats the automatic choice as Charline", () => {
    expect(cloudVoiceName(null)).toBe("fr-BE-CharlineNeural");
    expect(cloudVoiceName("")).toBe("fr-BE-CharlineNeural");
  });

  it("keeps a known cloud voice and refuses an unknown one", () => {
    expect(cloudVoiceName("azure:fr-BE-GerardNeural")).toBe("fr-BE-GerardNeural");
    expect(cloudVoiceName("azure:en-US-JennyNeural")).toBeNull();
  });

  it("means no cloud voice when a phone voice is chosen", () => {
    expect(cloudVoiceName("com.apple.voice.compact.fr-FR.Thomas")).toBeNull();
    expect(cloudVoiceLabel("com.apple.voice.compact.fr-FR.Thomas")).toBeNull();
  });

  it("labels the automatic choice as Charline", () => {
    expect(cloudVoiceLabel(null)).toContain("Charline");
  });
});

describe("cloudSay", () => {
  it("fetches the line from /api/tts and plays it", async () => {
    const l = line();
    expect(cloudSay("Bonjour Thierry", l)).toBe(true);
    await flush();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tts");
    expect(JSON.parse(String(init.body))).toEqual({ text: "Bonjour Thierry", voice: "fr-BE-CharlineNeural" });
    expect(l.onStart).toHaveBeenCalled();
    expect(l.onDone).toHaveBeenCalledTimes(1);
    expect(l.fallback).not.toHaveBeenCalled();
  });

  it("refuses empty or too long text so the phone voice says it", () => {
    expect(cloudSay("   ", line())).toBe(false);
    expect(cloudSay("a".repeat(501), line())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hands the line to the phone voice when the server fails, then rests", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 503 }));
    const l = line();
    expect(cloudSay("Arrêt suivant", l)).toBe(true);
    await flush();
    await flush();
    expect(l.onDone).toHaveBeenCalledTimes(1);
    expect(l.fallback).toHaveBeenCalledTimes(1);
    expect(FakeAudio.played).toEqual([]);
    // Resting after a failure: the next line goes straight to the phone voice.
    expect(cloudSay("Encore", line())).toBe(false);
  });

  it("falls back when the browser refuses to play", async () => {
    FakeAudio.failPlay = true;
    const l = line();
    cloudSay("Bonjour", l);
    await flush();
    await flush();
    expect(l.fallback).toHaveBeenCalledTimes(1);
  });

  it("forgets waiting lines when hushed, without the phone voice", async () => {
    const a = line();
    const b = line();
    cloudSay("Un", a);
    cloudSay("Deux", b);
    hushCloud();
    await flush();
    await flush();
    expect(a.fallback).not.toHaveBeenCalled();
    expect(b.fallback).not.toHaveBeenCalled();
    expect(b.onStart).not.toHaveBeenCalled();
  });
});
