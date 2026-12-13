import { describe, expect, it } from "vitest";
import { connectionLabel, connectionSentence, connectionStopIndex } from "./connections.ts";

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
