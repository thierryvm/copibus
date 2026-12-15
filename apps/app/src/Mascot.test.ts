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
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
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
      expect(spoken.map((u) => u.text)).toEqual(["Terminus : È-waille Gare S N C B.", "Pause prévue de 12 minutes."]);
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
      expect(spoken.at(-1)?.text).toBe("Prochain arrêt : Ba-neu Église.");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
