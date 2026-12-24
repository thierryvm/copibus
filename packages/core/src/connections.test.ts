import { describe, expect, it } from "vitest";
import {
  connectionLabel,
  connectionRole,
  connectionRoleLabel,
  connectionSentence,
  connectionState,
  connectionStopIndex,
  connectionVerdict,
} from "./connections.ts";

const hamoir = { at: "17:07", stop: "Aywaille gare", line: "165", trip: "217", time: "17:10", toward: "Hamoir" };

describe("connections", () => {
  it("says and shows the other bus, its time and where it goes", () => {
    expect(connectionSentence(hamoir)).toBe("Correspondance à Aywaille gare : ligne 165, voyage 217, à 17 h 10, vers Hamoir.");
    expect(connectionLabel(hamoir)).toBe("17:07 Aywaille gare : ligne 165, voyage 217 à 17:10, vers Hamoir");
    expect(connectionSentence({ at: "07:03", stop: "Chênée Pont", line: "65", trip: "10", from: "Sprimont Fond Leval" })).toBe(
      "Correspondance à Chênée Pont : ligne 65, voyage 10, qui vient de Sprimont Fond Leval.",
    );
    expect(connectionSentence({ at: "10:00", stop: "X", line: "65", time: "10:00" })).toBe("Correspondance à X : ligne 65, à 10 heures.");
  });

  it("finds the stop by the sheet's minute, never by a guess", () => {
    const times = [
      { arrival: 16 * 3600 + 40 * 60, departure: 16 * 3600 + 40 * 60 },
      { arrival: 17 * 3600 + 7 * 60, departure: 17 * 3600 + 7 * 60 + 30 },
    ];
    expect(connectionStopIndex(times, hamoir)).toBe(1);
    expect(connectionStopIndex(times, { ...hamoir, at: "17:30" })).toBeNull();
  });

  it("prefers the sheet's stop when two stops share the minute", () => {
    const same = 17 * 3600 + 7 * 60;
    const times = [
      { arrival: same, departure: same },
      { arrival: same + 40, departure: same + 50 },
    ];
    expect(connectionStopIndex(times, hamoir, ["AYWAILLE Place", "AYWAILLE Gare"])).toBe(1);
    expect(connectionStopIndex(times, hamoir)).toBe(0);
  });
});

describe("do I wait or do I go", () => {
  const chenee = { at: "07:05", stop: "Chênée Pont", line: "65", trip: "10", time: "07:03", from: "Sprimont Fond Leval" };
  const at = (clock: string) => {
    const [h, m] = clock.split(":");
    return Number(h) * 3600 + Number(m) * 60;
  };

  it("reads who waits from the sheet, and lets the sheet say it outright", () => {
    expect(connectionRole(chenee)).toBe("driver");
    expect(connectionRole(hamoir)).toBe("other");
    expect(connectionRole({ at: "07:29", stop: "Louveigné Tilleul", line: "727", from: "Sprimont", toward: "Verviers" })).toBe("unknown");
    expect(connectionRole({ at: "07:29", stop: "Louveigné Tilleul", line: "727", from: "Sprimont", toward: "Verviers", waits: "driver" })).toBe("driver");
    expect(connectionRoleLabel(chenee)).toBe("Tu l'attends");
  });

  it("says plainly that the awaited bus has gone", () => {
    const s = connectionState(chenee, at("07:06"), { metres: 600, motion: "leaving" });
    expect(s).toEqual({ kind: "gone" });
    const v = connectionVerdict(chenee, s);
    expect(v.tone).toBe("go");
    expect(v.sentence).toBe("Ta correspondance, la 65, est déjà passée : tu peux y aller.");
  });

  it("tells how long to wait, from when it is expected at the stop", () => {
    const s = connectionState(chenee, at("07:02"), { metres: 2500, motion: "approaching", etaSec: at("07:05") });
    expect(s).toEqual({ kind: "coming", minutes: 3 });
    expect(connectionVerdict(chenee, s)).toMatchObject({ tone: "wait", label: "Attends la 65 : elle arrive dans 3 min", sentence: "Attends la 65, elle arrive dans 3 minutes." });
  });

  it("falls back on the distance when its route does not tell", () => {
    expect(connectionState(chenee, at("07:10"), { metres: 1000, motion: "approaching" })).toEqual({ kind: "coming", minutes: 2 });
  });

  it("says when the bus has ended its trip at the stop", () => {
    const s = connectionState(chenee, at("07:06"), { metres: 200, motion: "arrived" });
    expect(s).toEqual({ kind: "arrived" });
    expect(connectionVerdict(chenee, s)).toMatchObject({ tone: "go", sentence: "La 65 est arrivée : prends ses voyageurs et tu peux y aller." });
    expect(connectionVerdict(hamoir, s)).toMatchObject({ tone: "info", sentence: "La 165 est arrivée à l'arrêt." });
  });

  it("says when the bus is at the stop", () => {
    expect(connectionVerdict(chenee, connectionState(chenee, at("07:04"), { metres: 80, motion: "at-stop" })).sentence).toBe(
      "La 65 est à l'arrêt : prends ses voyageurs avant de partir.",
    );
    expect(connectionVerdict(hamoir, { kind: "here" }).sentence).toBe("La 165 est à l'arrêt, elle t'attend.");
  });

  it("without a live position, never says the bus has gone", () => {
    expect(connectionState(chenee, at("07:01"), null)).toEqual({ kind: "due", minutes: 2 });
    expect(connectionVerdict(chenee, { kind: "due", minutes: 2 }).sentence).toBe("Attends la 65 de 7 h 03, prévue dans 2 minutes.");
    const late = connectionState(chenee, at("07:06"), null);
    expect(late).toEqual({ kind: "unsure", minutes: 3 });
    const v = connectionVerdict(chenee, late);
    expect(v.tone).toBe("info");
    expect(v.sentence).toBe("La 65 était prévue à 7 h 03. Je n'ai pas sa position en direct : vérifie si elle est passée.");
    expect(connectionState({ at: "17:17", stop: "Louveigné Tilleul", line: "727", trip: "12" }, at("17:15"), null)).toEqual({ kind: "none" });
  });

  it("says where the bus goes when the other one holds for us", () => {
    expect(connectionVerdict(hamoir, connectionState(hamoir, at("17:05"), null)).sentence).toBe("La 165 de 17 h 10 prendra tes voyageurs.");
  });
});
