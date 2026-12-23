import { beforeEach, describe, expect, it } from "vitest";
import { VOICE_LOG_MAX, VOICE_SAID_MAX, clearVoiceLog, describeCut, exportVoiceLog, logVoiceCut, noteClosedMidLine, noteLineEnd, noteLineStart, readSaid, readVoiceLog, setVoiceContext } from "./voiceLog.ts";

function memoryStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe("voice cut journal", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", { value: memoryStorage(), configurable: true });
    setVoiceContext(null, null);
  });

  it("notes a cut with place rounded to ~100 m and the course", () => {
    setVoiceContext([50.5712345, 5.6987654], "203 · 12:45 64-18");
    logVoiceCut({ text: "Prochain arrêt : Banneux", engine: "phone:Thomas", cause: "engine-error", detail: "interrupted" }, new Date("2026-12-21T15:00:00Z"));
    const cut = readVoiceLog()[0];
    if (!cut) throw new Error("no cut");
    expect(cut).toMatchObject({ pos: [50.571, 5.699], context: "203 · 12:45 64-18", cause: "engine-error", detail: "interrupted", retried: false });
    expect(describeCut(cut)).toContain("engine-error (interrupted)");
  });

  it("keeps only the latest entries", () => {
    for (let i = 0; i < VOICE_LOG_MAX + 5; i++) logVoiceCut({ text: `n${i}`, engine: "piper", cause: "audio-failed" });
    const list = readVoiceLog();
    expect(list).toHaveLength(VOICE_LOG_MAX);
    expect(list.at(-1)?.text).toBe(`n${VOICE_LOG_MAX + 4}`);
  });

  it("notes a line that froze or skipped though the player said it was whole", () => {
    const t = Date.parse("2026-12-23T18:00:00Z");
    noteLineStart("Prochain arrêt : Trooz", "azure", new Date(t));
    noteLineEnd(2_000, new Date(t + 2_300));
    expect(readVoiceLog()).toEqual([]);
    noteLineStart("Prochain arrêt : Banneux", "azure", new Date(t));
    noteLineEnd(2_000, new Date(t + 3_500));
    expect(readVoiceLog()).toMatchObject([{ cause: "audio-uneven", detail: "3.5 s for 2.0 s" }]);
    expect(readSaid()).toMatchObject([{ ms: 2_300, clipMs: 2_000 }, { ms: 3_500 }]);
    expect(JSON.parse(exportVoiceLog()).said).toHaveLength(2);
  });

  it("notes once, at launch, a line the phone closed the app on", () => {
    noteLineStart("Prochain arrêt : Trooz", "azure", new Date("2026-12-23T18:00:00Z"));
    noteClosedMidLine();
    noteClosedMidLine();
    expect(readVoiceLog()).toMatchObject([{ cause: "app-closed", at: "2026-12-23T18:00:00.000Z" }]);
  });

  it("keeps only the last lines said", () => {
    for (let i = 0; i < VOICE_SAID_MAX + 3; i++) {
      noteLineStart(`n${i}`, "azure");
      noteLineEnd();
    }
    expect(readSaid()).toHaveLength(VOICE_SAID_MAX);
  });

  it("survives a corrupt journal and exports as JSON", () => {
    localStorage.setItem("copibus.voice.cuts", "{nope");
    expect(readVoiceLog()).toEqual([]);
    logVoiceCut({ text: "x", engine: "azure", cause: "clip-deadline" });
    expect(JSON.parse(exportVoiceLog()).cuts).toHaveLength(1);
    clearVoiceLog();
    expect(readVoiceLog()).toEqual([]);
  });
});
