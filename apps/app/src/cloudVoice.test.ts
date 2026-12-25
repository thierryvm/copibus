import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIP_DEADLINE_MS, cloudPending, cloudSay, cloudVoiceLabel, hushCloud, naturalVoice, OWNER_HEADER, prepareClip, resetCloudVoice } from "./cloudVoice.ts";
import { OWNER_CODE_KEY, VOICE_KEY } from "./settings.ts";

/** A phone's storage, in memory. */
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
let storage: FakeStorage;
const PIPER_READY = "copibus.voice.piper.fr_FR-upmc-medium";

// Silent fakes only: no real audio element ever plays in these tests.
class FakeAudio {
  static played: string[] = [];
  static failPlay = false;
  /** iOS sometimes neither ends nor fails: the element just stays silent. */
  static hang = false;
  /** play() resolves, then the sound stops halfway without any event. */
  static stall = false;
  /** play() resolves, then iOS pauses the element halfway (a call, Siri). */
  static interrupt = false;
  /** Same, but only for the first plays: the sound comes back afterwards. */
  static interruptTimes = 0;
  /** The end comes at 0.5 s of a 2 s clip, for the first plays only. */
  static endEarlyTimes = 0;
  /** Where in the clip each play started. */
  static startedAt: number[] = [];
  src = "";
  duration = Number.NaN;
  currentTime = 0;
  onloadedmetadata: (() => void) | null = null;
  playbackRate = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onpause: (() => void) | null = null;
  paused = 0;
  play(): Promise<void> {
    FakeAudio.played.push(this.src);
    FakeAudio.startedAt.push(this.currentTime);
    if (FakeAudio.failPlay) return Promise.reject(new Error("blocked"));
    if (FakeAudio.hang) return new Promise(() => {});
    if (FakeAudio.stall) {
      this.duration = 2;
      this.currentTime = 1;
      setTimeout(() => this.onloadedmetadata?.(), 0);
      return Promise.resolve();
    }
    if (FakeAudio.interrupt || FakeAudio.interruptTimes > 0) {
      FakeAudio.interruptTimes--;
      this.duration = 2;
      this.currentTime = 0.8;
      setTimeout(() => this.onpause?.(), 0);
      return Promise.resolve();
    }
    if (FakeAudio.endEarlyTimes > 0) {
      FakeAudio.endEarlyTimes--;
      this.duration = 2;
      this.currentTime = 0.5;
      setTimeout(() => this.onended?.(), 0);
      return Promise.resolve();
    }
    // A real element ends well after play() has resolved, and fires "pause" just before "ended".
    setTimeout(() => {
      this.duration = 1;
      this.currentTime = 1;
      this.onpause?.();
      this.onended?.();
    }, 0);
    return Promise.resolve();
  }
  pause(): void {
    this.paused++;
  }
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
  FakeAudio.hang = false;
  FakeAudio.stall = false;
  FakeAudio.interrupt = false;
  FakeAudio.interruptTimes = 0;
  FakeAudio.endEarlyTimes = 0;
  FakeAudio.startedAt = [];
  fetchMock = vi.fn(async () => new Response(new Blob([new Uint8Array([1, 2, 3])], { type: "audio/mpeg" })));
  vi.stubGlobal("Audio", FakeAudio);
  vi.stubGlobal("fetch", fetchMock);
  storage = new FakeStorage();
  // The owner's phone by default: Charline is unlocked.
  storage.setItem(OWNER_CODE_KEY, "owner-code-123456");
  vi.stubGlobal("localStorage", storage);
  let n = 0;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: () => {} }));
  resetCloudVoice();
});

afterEach(() => {
  resetCloudVoice();
  vi.unstubAllGlobals();
});

describe("naturalVoice", () => {
  it("gives the owner Charline by default", () => {
    expect(naturalVoice(null, true)).toMatchObject({ kind: "azure", voice: "fr-BE-CharlineNeural" });
    expect(naturalVoice("", true)).toMatchObject({ kind: "azure", voice: "fr-BE-CharlineNeural" });
    expect(cloudVoiceLabel(null, true)).toContain("Charline");
  });

  it("keeps a known Azure voice for the owner and refuses an unknown one", () => {
    expect(naturalVoice("azure:fr-BE-GerardNeural", true)).toMatchObject({ kind: "azure", voice: "fr-BE-GerardNeural" });
    expect(naturalVoice("azure:en-US-JennyNeural", true)).toBeNull();
  });

  it("never gives Azure to a colleague: Piper once downloaded, else the phone's voice", () => {
    expect(naturalVoice(null, false)).toBeNull();
    expect(naturalVoice("azure:fr-BE-CharlineNeural", false)).toBeNull();
    storage.setItem(PIPER_READY, `/${__VOICE_BASE__}`);
    expect(naturalVoice(null, false)).toMatchObject({ kind: "piper", label: expect.stringContaining("Jessica") });
    expect(naturalVoice("azure:fr-BE-CharlineNeural", false)).toMatchObject({ kind: "piper" });
  });

  it("needs a Piper voice to be downloaded, for this version of the app", () => {
    expect(naturalVoice("piper:jessica", false)).toBeNull();
    storage.setItem(PIPER_READY, "/voix/older");
    expect(naturalVoice("piper:jessica", false)).toBeNull();
    storage.setItem(PIPER_READY, `/${__VOICE_BASE__}`);
    expect(naturalVoice("piper:jessica", true)).toMatchObject({ kind: "piper" });
    // Siwis lives in another model: not downloaded yet.
    expect(naturalVoice("piper:siwis", false)).toBeNull();
    expect(naturalVoice("piper:pierre", false)).toBeNull();
  });

  it("means no natural voice when a phone voice is chosen", () => {
    expect(naturalVoice("com.apple.voice.compact.fr-FR.Thomas", true)).toBeNull();
    expect(cloudVoiceLabel("com.apple.voice.compact.fr-FR.Thomas", true)).toBeNull();
  });
});

describe("cloudSay", () => {
  it("lets the phone voice speak at once while a chosen Piper voice is not loaded", () => {
    storage.removeItem(OWNER_CODE_KEY);
    storage.setItem(PIPER_READY, `/${__VOICE_BASE__}`);
    storage.setItem(VOICE_KEY, "piper:jessica");
    const l = line();
    // No waiting on a load of several seconds, and no minute of rest after it.
    expect(cloudSay("Arrêt suivant", l)).toBe(false);
    expect(cloudPending()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(l.fallback).not.toHaveBeenCalled();
  });

  it("fetches the line from /api/tts and plays it", async () => {
    const l = line();
    expect(cloudSay("Bonjour Thierry", l)).toBe(true);
    await flush();
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/tts");
    expect(JSON.parse(String(init.body))).toEqual({ text: "Bonjour Thierry", voice: "fr-BE-CharlineNeural" });
    expect((init.headers as Record<string, string>)[OWNER_HEADER]).toBe("owner-code-123456");
    expect(l.onStart).toHaveBeenCalled();
    expect(l.onDone).toHaveBeenCalledTimes(1);
    expect(l.fallback).not.toHaveBeenCalled();
  });

  it("leaves a colleague without a downloaded voice to the phone's voice", () => {
    storage.removeItem(OWNER_CODE_KEY);
    expect(cloudSay("Bonjour", line())).toBe(false);
    storage.setItem(VOICE_KEY, "azure:fr-BE-CharlineNeural");
    expect(cloudSay("Bonjour", line())).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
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

  it("says a line prepared ahead without the network, fetched only once", async () => {
    prepareClip("Prochain arrêt : Trooz", 1);
    prepareClip("Prochain arrêt : Trooz", 1);
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockRejectedValue(new Error("dead spot"));
    const l = line();
    cloudSay("Prochain arrêt : Trooz", l);
    await vi.waitFor(() => expect(l.onDone).toHaveBeenCalledTimes(1));
    expect(l.fallback).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("asks again, when due, for a line that could not be prepared, and notes why it failed", async () => {
    fetchMock.mockResolvedValueOnce(new Response("", { status: 503 }));
    prepareClip("Un", 1);
    await flush();
    const a = line();
    cloudSay("Un", a);
    await vi.waitFor(() => expect(a.onStart).toHaveBeenCalledTimes(1));
    fetchMock.mockResolvedValueOnce(new Response("", { status: 429 }));
    const b = line();
    cloudSay("Deux", b);
    await vi.waitFor(() => expect(b.fallback).toHaveBeenCalledTimes(1));
    expect(storage.getItem("copibus.voice.cuts")).toContain("server 429");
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

  it("never falls mute when the audio element stays silent: the line goes to the phone voice", async () => {
    vi.useFakeTimers();
    try {
      FakeAudio.hang = true;
      const a = line();
      const b = line();
      expect(cloudSay("Un", a)).toBe(true);
      expect(cloudSay("Deux", b)).toBe(true);
      await vi.advanceTimersByTimeAsync(10);
      expect(cloudPending()).toBe(2);
      await vi.advanceTimersByTimeAsync(31_000);
      // Stuck before it ever started: both lines are said by the phone's voice.
      expect(a.fallback).toHaveBeenCalledTimes(1);
      expect(b.fallback).toHaveBeenCalledTimes(1);
      expect(cloudPending()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("says a clip again with the phone voice when it stalls halfway", async () => {
    vi.useFakeTimers();
    try {
      FakeAudio.stall = true;
      const a = line();
      const b = line();
      cloudSay("Un", a);
      cloudSay("Deux", b);
      // The clip comes from a real (fake) fetch: wait for it, however slow the machine.
      await vi.waitFor(() => expect(a.onStart).toHaveBeenCalledTimes(1));
      // 2 s of clip plus the margin: the watchdog finds it was never heard out.
      await vi.advanceTimersByTimeAsync(7_000);
      expect(a.fallback).toHaveBeenCalledTimes(1);
      expect(b.fallback).toHaveBeenCalledTimes(1);
      expect(cloudPending()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("notices a clip frozen halfway within seconds, not after its whole length", async () => {
    vi.useFakeTimers();
    try {
      FakeAudio.stall = true; // 2 s long, stuck at 1 s: the old wait was 2 s + 4 s
      const a = line();
      cloudSay("Prochain arrêt : Gomzé", a);
      await vi.waitFor(() => expect(a.onStart).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(4_500);
      expect(a.fallback).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops a line that became pointless while it waited, and says the next one", async () => {
    const a = line();
    const stale = { ...line(), valid: vi.fn(() => false) };
    const c = line();
    cloudSay("Un", a);
    cloudSay("Périmé", stale);
    cloudSay("Trois", c);
    await flush();
    await flush();
    await flush();
    expect(a.onDone).toHaveBeenCalledTimes(1);
    expect(stale.valid).toHaveBeenCalled();
    expect(stale.onStart).not.toHaveBeenCalled();
    expect(stale.fallback).not.toHaveBeenCalled();
    expect(stale.onDone).toHaveBeenCalledTimes(1);
    expect(c.onStart).toHaveBeenCalledTimes(1);
    expect(FakeAudio.played).toHaveLength(2);
  });

  it("hands a clip that is too slow to the phone voice", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(() => new Promise(() => {}));
      const l = line();
      expect(cloudSay("Arrêt suivant", l)).toBe(true);
      await vi.advanceTimersByTimeAsync(CLIP_DEADLINE_MS + 10);
      expect(l.fallback).toHaveBeenCalledTimes(1);
      expect(cloudPending()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("plays a clip on from where iOS cut it, never starting the sentence again in another voice", async () => {
    FakeAudio.interruptTimes = 1; // cut at 0.8 s, then the sound comes back
    const a = line();
    const b = line();
    cloudSay("Prochain arrêt : Gomzé", a);
    cloudSay("Deux", b);
    await vi.waitFor(() => expect(b.onDone).toHaveBeenCalledTimes(1));
    expect(a.onStart).toHaveBeenCalledTimes(1);
    expect(a.onDone).toHaveBeenCalledTimes(1);
    expect(a.fallback).not.toHaveBeenCalled();
    expect(b.fallback).not.toHaveBeenCalled();
    expect(FakeAudio.played[1]).toBe(FakeAudio.played[0]);
    expect(FakeAudio.startedAt[1]).toBeCloseTo(0.55);
  });

  it("plays a clip on when its end is reported too soon", async () => {
    FakeAudio.endEarlyTimes = 1;
    const a = line();
    cloudSay("Prochain arrêt : Trooz", a);
    await vi.waitFor(() => expect(a.onDone).toHaveBeenCalledTimes(1));
    expect(FakeAudio.startedAt[1]).toBeCloseTo(0.25);
    expect(a.fallback).not.toHaveBeenCalled();
  });

  it("does not play a cut clip on once Ève was silenced", async () => {
    FakeAudio.interruptTimes = 1;
    const a = line();
    cloudSay("Un", a);
    await vi.waitFor(() => expect(a.onStart).toHaveBeenCalledTimes(1));
    await flush();
    hushCloud();
    await new Promise((r) => setTimeout(r, 400));
    expect(FakeAudio.played).toHaveLength(1);
    expect(a.fallback).not.toHaveBeenCalled();
  });

  it("hands the line to the phone voice when iOS keeps pausing the clip", async () => {
    FakeAudio.interrupt = true;
    const a = line();
    const b = line();
    cloudSay("Un", a);
    cloudSay("Deux", b);
    await vi.waitFor(() => expect(a.fallback).toHaveBeenCalledTimes(1), 2_000);
    expect(FakeAudio.played).toHaveLength(3);
    // No watchdog wait: the cut line and the next one are said by the phone's voice.
    expect(b.fallback).toHaveBeenCalledTimes(1);
    expect(cloudPending()).toBe(0);
  });

  it("takes the pause at the natural end of a clip as the end, not a cut", async () => {
    const a = line();
    const b = line();
    cloudSay("Un", a);
    cloudSay("Deux", b);
    await vi.waitFor(() => expect(b.onDone).toHaveBeenCalledTimes(1));
    expect(a.fallback).not.toHaveBeenCalled();
    expect(b.fallback).not.toHaveBeenCalled();
  });
});
