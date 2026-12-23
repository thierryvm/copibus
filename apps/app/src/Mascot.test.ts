import { describe, expect, it, vi } from "vitest";
import { nextMouthOpening } from "./Mascot.tsx";

describe("nextMouthOpening", () => {
  it("returns the closed position when the mouth closes", () => {
    expect(nextMouthOpening(false, () => 0.9)).toBe(0.25);
  });

  it("opens between half and fully open", () => {
    expect(nextMouthOpening(true, () => 0)).toBe(0.5);
    expect(nextMouthOpening(true, () => 0.999)).toBeCloseTo(0.9995);
  });
});

describe("assistant name", () => {
  it("defaults to EVE", async () => {
    const { NAME } = await import("./Mascot.tsx");
    expect(NAME).toBe("EVE");
  });
});

describe("speech", () => {
  class FakeUtterance {
    lang = "";
    voice: unknown = null;
    rate = 1;
    pitch = 1;
    onend: (() => void) | null = null;
    onerror: ((e?: { error: string }) => void) | null = null;
    constructor(readonly text: string) {}
  }
  function fakeSynth() {
    const spoken: FakeUtterance[] = [];
    const synth = {
      speaking: false,
      pending: false,
      cancelled: 0,
      getVoices: () => [],
      speak: (u: FakeUtterance) => {
        spoken.push(u);
        synth.speaking = true;
      },
      cancel: () => {
        synth.cancelled += 1;
        synth.speaking = false;
      },
    };
    return { synth, spoken };
  }

  it("splits a text into sentences, keeping abbreviations whole", async () => {
    const { speechChunks } = await import("./Mascot.tsx");
    expect(speechChunks("Prochain arrêt : TROOZ Gare S.N.C.B. dans 300 mètres. Eh oh ! Départ dans 2 minutes.")).toEqual([
      "Prochain arrêt : TROOZ Gare S.N.C.B. dans 300 mètres.",
      "Eh oh !",
      "Départ dans 2 minutes.",
    ]);
    expect(speechChunks("Prochain arrêt : St. Hubert Place. Terminus.")).toEqual(["Prochain arrêt : St. Hubert Place.", "Terminus."]);
  });

  it("queues a driving announcement behind the one playing, never cutting it", async () => {
    const { synth, spoken } = fakeSynth();
    vi.stubGlobal("window", { speechSynthesis: synth });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    try {
      const { sayAfter, sayNow } = await import("./Mascot.tsx");
      sayNow("Terminus : Aywaille Gare SNCB.");
      const cutsBefore = synth.cancelled;
      sayAfter("Pause prévue de 12 minutes.");
      expect(synth.cancelled).toBe(cutsBefore);
      expect(spoken.map((u) => u.text)).toEqual(["Terminus : Èwaille Gare S N C B.", "Pause prévue de 12 minutes."]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("unlocks the phone's voice without opening its engine, which would lower the natural voice", async () => {
    const { synth, spoken } = fakeSynth();
    vi.stubGlobal("window", { speechSynthesis: { ...synth, resume: () => {} } });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    try {
      const { wakeEve } = await import("./Mascot.tsx");
      wakeEve();
      // Only an empty text stays out of the iOS engine: a blank, even at volume 0, lowers every other sound.
      expect(spoken.map((u) => u.text)).toEqual([""]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses what does not fit the queue, and restarts an engine stuck for long", async () => {
    const { synth, spoken } = fakeSynth();
    vi.stubGlobal("window", { speechSynthesis: synth });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    try {
      const { sayAfter, sayNow } = await import("./Mascot.tsx");
      const t0 = Date.now();
      sayNow("Un. Deux. Trois.");
      expect(sayAfter("Quatre. Cinq.", t0)).toBe(false);
      expect(sayAfter("Quatre.", t0)).toBe(true);
      expect(spoken).toHaveLength(4);
      const cuts = synth.cancelled;
      // Still "speaking" a minute later without any event: stuck, so it restarts.
      expect(sayAfter("Prochain arrêt : Banneux Eglise.", t0 + 60_000)).toBe(true);
      expect(synth.cancelled).toBe(cuts + 1);
      expect(spoken.at(-1)?.text).toBe("Prochain arrêt : Baneu Église.");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("speaks a bit slower than the engine's default, and an alert a bit firmer", async () => {
    const { synth, spoken } = fakeSynth();
    vi.stubGlobal("window", { speechSynthesis: synth });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    try {
      const { sayNow } = await import("./Mascot.tsx");
      sayNow("Prochain arrêt : Banneux Eglise");
      expect(spoken.at(-1)?.text).toBe("Prochain arrêt : Baneu Église.");
      expect(spoken.at(-1)?.rate).toBeLessThan(1);
      sayNow("Hors itinéraire.", "alerte");
      expect(spoken.at(-1)?.pitch).toBeLessThan(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says a sentence again with another voice when an online voice has no network", async () => {
    const { synth, spoken } = fakeSynth();
    const online = { name: "Microsoft Charline Online (Natural) - French (Belgium)", lang: "fr-BE", voiceURI: "charline", localService: false };
    const local = { name: "Thomas", lang: "fr-FR", voiceURI: "thomas", localService: true };
    synth.getVoices = () => [online, local] as never;
    vi.stubGlobal("window", { speechSynthesis: synth });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    try {
      const { sayNow } = await import("./Mascot.tsx");
      sayNow("Terminus.");
      expect(spoken.at(-1)?.voice).toBe(online);
      spoken.at(-1)?.onerror?.({ error: "network" });
      expect(spoken.at(-1)?.text).toBe("Terminus.");
      expect(spoken.at(-1)?.voice).toBe(local);
      // The failed voice stays aside: the next sentence starts with the local one.
      sayNow("Prochain arrêt.");
      expect(spoken.at(-1)?.voice).toBe(local);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says a sentence once more when something else took the sound, but never after our own cut", async () => {
    const { synth, spoken } = fakeSynth();
    vi.stubGlobal("window", { speechSynthesis: synth });
    vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
    try {
      const { hushEve, sayNow } = await import("./Mascot.tsx");
      sayNow("Terminus.");
      const before = spoken.length;
      spoken.at(-1)?.onerror?.({ error: "interrupted" });
      expect(spoken).toHaveLength(before + 1);
      expect(spoken.at(-1)?.text).toBe("Terminus.");
      // Once only: a sound that stays taken must not make her loop.
      spoken.at(-1)?.onerror?.({ error: "interrupted" });
      expect(spoken).toHaveLength(before + 1);
      // An engine that reports the cancel at once must not bring back what we silenced.
      sayNow("Prochain arrêt.");
      const last = spoken.at(-1);
      synth.cancel = () => last?.onerror?.({ error: "canceled" });
      hushEve();
      expect(spoken.at(-1)).toBe(last);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
