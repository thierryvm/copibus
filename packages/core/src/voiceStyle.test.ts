import { describe, expect, it } from "vitest";
import { chooseVoice, voiceGender, naturalPhrasing, prosody, rankVoices, voiceLabel, voiceScore, withSmile, SMILE_CHANCE } from "./voiceStyle.ts";

const v = (name: string, lang: string, extra: { voiceURI?: string; localService?: boolean } = {}) => ({ name, lang, ...extra });

describe("rankVoices", () => {
  it("puts a natural French voice first and leaves out novelty and foreign voices", () => {
    const voices = [
      v("Samantha", "en-US"),
      v("Grandpa (French (France))", "fr-FR"),
      v("Amélie", "fr-CA", { voiceURI: "com.apple.voice.compact.fr-CA.Amelie" }),
      v("Thomas", "fr-FR", { voiceURI: "com.apple.voice.compact.fr-FR.Thomas" }),
      v("Microsoft Charline Online (Natural) - French (Belgium)", "fr-BE", { localService: false }),
    ];
    expect(rankVoices(voices).map((x) => x.name)).toEqual([
      "Microsoft Charline Online (Natural) - French (Belgium)",
      "Amélie",
      "Thomas",
    ]);
  });

  it("puts any woman's voice before a man's, even a better-sounding one", () => {
    const iphone = [v("Thomas", "fr-FR"), v("Daniel (Enhanced)", "fr-FR"), v("Amélie", "fr-CA"), v("Marie", "fr-FR")];
    expect(rankVoices(iphone).map((x) => x.name)).toEqual(["Marie", "Amélie", "Daniel (Enhanced)", "Thomas"]);
    expect(voiceGender(v("Google français", "fr-FR"))).toBe("female");
    expect(voiceGender(v("Microsoft Henri Online (Natural) - French (France)", "fr-FR"))).toBe("male");
    expect(voiceGender(v("fr-fr-x-frc-local", "fr-FR"))).toBe("unknown");
  });

  it("prefers Belgian French, then France, at equal quality", () => {
    expect(voiceScore(v("A", "fr-BE"))).toBeGreaterThan(voiceScore(v("B", "fr-FR")));
    expect(voiceScore(v("B", "fr-FR"))).toBeGreaterThan(voiceScore(v("C", "fr-CA")));
  });

  it("ranks an enhanced voice above a compact one", () => {
    const compact = v("Thomas", "fr-FR", { voiceURI: "com.apple.voice.compact.fr-FR.Thomas" });
    const enhanced = v("Thomas (Enhanced)", "fr-FR", { voiceURI: "com.apple.voice.enhanced.fr-FR.Thomas" });
    expect(rankVoices([compact, enhanced])[0]).toBe(enhanced);
  });

  it("accepts Android's underscore language tags", () => {
    expect(voiceScore(v("Google français", "fr_FR"))).toBeGreaterThan(0);
  });
});

describe("chooseVoice", () => {
  const thomas = v("Thomas", "fr-FR", { voiceURI: "thomas" });
  const amelie = v("Amélie", "fr-CA", { voiceURI: "amelie" });
  it("keeps the driver's choice when the device has it", () => {
    expect(chooseVoice([thomas, amelie], "amelie")).toBe(amelie);
  });
  it("falls back to a woman's voice when the choice is gone: Ève is a woman", () => {
    expect(chooseVoice([thomas, amelie], "aude")).toBe(amelie);
    expect(chooseVoice([thomas, amelie], null)).toBe(amelie);
  });
  it("keeps a man's voice only when the driver chose it", () => {
    expect(chooseVoice([thomas, amelie], "thomas")).toBe(thomas);
  });
  it("never keeps a chosen voice that is not French", () => {
    expect(chooseVoice([thomas, v("Samantha", "en-US", { voiceURI: "sam" })], "sam")).toBe(thomas);
  });
});

describe("voiceLabel", () => {
  it("says where the voice is from and whether it needs the network", () => {
    expect(voiceLabel(v("Microsoft Charline Online (Natural) - French (Belgium)", "fr-BE", { localService: false }))).toBe(
      "Charline Online (Belgique, femme, naturelle, en ligne)",
    );
    expect(voiceLabel(v("Thomas", "fr-FR"))).toBe("Thomas (France, homme)");
  });
});

describe("prosody", () => {
  it("keeps an announcement at the chosen speed and normal pitch", () => {
    expect(prosody("info")).toEqual({ rate: 0.96, pitch: 1 });
    expect(prosody("info", "lent")).toEqual({ rate: 0.88, pitch: 1 });
  });
  it("makes an alert quicker and firmer, a calm moment slower and brighter, both slightly", () => {
    const alert = prosody("alerte");
    const calm = prosody("detente");
    expect(alert.rate).toBeGreaterThan(0.96);
    expect(alert.pitch).toBeLessThan(1);
    expect(calm.rate).toBeLessThan(0.96);
    expect(calm.pitch).toBeGreaterThan(1);
    expect(Math.abs(calm.pitch - 1)).toBeLessThanOrEqual(0.1);
  });
});

describe("naturalPhrasing", () => {
  it("ends a sentence so the voice falls instead of hanging", () => {
    expect(naturalPhrasing("Prochain arrêt : Liège, quai C")).toBe("Prochain arrêt : Liège, quai C.");
    expect(naturalPhrasing("Eh oh !")).toBe("Eh oh !");
  });
  it("turns dashes, arrows and brackets into pauses", () => {
    expect(naturalPhrasing("64 3 → Aywaille (Gare) - à vide")).toBe("64 3 vers Aywaille, Gare, à vide.");
    expect(naturalPhrasing("Banneux (Église)")).toBe("Banneux, Église.");
  });
  it("splits on a semicolon into two sentences", () => {
    expect(naturalPhrasing("Pause courte; départ à 8 h 12")).toBe("Pause courte. Départ à 8 h 12.");
  });
  it("leaves hyphenated names and numbers alone", () => {
    expect(naturalPhrasing("Rouge-Minière, 2-3 minutes")).toBe("Rouge-Minière, 2-3 minutes.");
  });
});

describe("withSmile", () => {
  it("adds a light line about one time in five", () => {
    expect(withSmile("cafe", "Tu as 12 minutes.", () => SMILE_CHANCE)).toBe("Tu as 12 minutes.");
    const said = withSmile("cafe", "Tu as 12 minutes.", () => 0);
    expect(said.startsWith("Tu as 12 minutes. ")).toBe(true);
    expect(said.length).toBeGreaterThan("Tu as 12 minutes. ".length);
  });
  it("keeps its frequency near one in five", () => {
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let smiles = 0;
    for (let i = 0; i < 2000; i++) if (withSmile("pret", "Prête.", rnd) !== "Prête.") smiles++;
    expect(smiles / 2000).toBeGreaterThan(0.15);
    expect(smiles / 2000).toBeLessThan(0.25);
  });
});
