import { describe, expect, it } from "vitest";
import { readQuestion } from "./eveQuestion.ts";
import { digitsFor } from "./spokenNumber.ts";

describe("numbers as the microphone writes them", () => {
  it.each([
    ["trois cent soixante deux", "362"],
    ["la sept cent vingt sept", "la 727"],
    ["trois cent quatre vingt huit", "388"],
    ["quatre vingt dix neuf", "99"],
    ["soixante et onze", "71"],
    ["nonante sept", "97"],
    ["deux cent un", "201"],
    ["cent quarante deux", "142"],
    ["une pause et un bus", "une pause et un bus"],
    ["la 65 et la 64", "la 65 et la 64"],
    ["", ""],
  ])("%s → %s", (said, digits) => expect(digitsFor(said)).toBe(digits));

  it("lets a spoken service number reach the question", () => {
    const said = "Salut Ève, est-ce que tu peux me dire combien de pauses j'ai sur mon service de dimanche, sur le service deux cent un ?";
    expect(readQuestion(said, "20261226", ["201"])).toEqual({ id: "break", ymd: "20261227", service: "201", all: true });
    expect(readQuestion("je travaille le vingt-huit décembre", "20261226")?.ymd).toBe("20261228");
  });
});
