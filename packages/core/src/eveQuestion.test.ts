import { describe, expect, it } from "vitest";
import { questionOf, type EveQuestion } from "./eveQuestion.ts";

const ASKED: readonly [EveQuestion, readonly string[]][] = [
  ["connection", ["Où est ma correspondance ?", "Est-ce qu'elle est déjà passée, ma correspondance ?", "La correspondance, elle arrive quand ?", "Ma correspondance est en retard ?", "ou est ma corespondance"]],
  ["stop", ["C'est quoi le prochain arrêt ?", "Le prochain arrêt, c'est lequel ?"]],
  ["end", ["À quelle heure je finis aujourd'hui ?", "Je finis quand ?", "je termine quand"]],
  ["departure", ["À quelle heure je repars ?", "Mon prochain départ est à quelle heure ?"]],
  ["delay", ["Je suis en retard ?", "J'ai combien de minutes de retard ?"]],
  ["break", ["Combien de temps il me reste de pause ?", "Elle dure combien de temps, ma pause ?", "j'ai une pause quand ?"]],
  ["next-duty", ["Est-ce que je travaille demain ?", "Je commence à quelle heure demain ?", "C'est quoi mon prochain service ?", "Quel service j'ai demain ?", "Quand est-ce que je retravaille ?"]],
  ["roadworks", ["Il y a des travaux aujourd'hui ?", "Il y a une déviation sur la ligne ?"]],
  ["repeat", ["Tu peux répéter ?", "Répète."]],
  ["hush", ["Tais-toi Ève."]],
];

describe("what the driver asks", () => {
  it.each(ASKED.flatMap(([id, texts]) => texts.map((t) => [t, id] as const)))("%s → %s", (text, id) => {
    expect(questionOf(text)).toBe(id);
  });

  it("finds the question behind what a recogniser misheard in bus noise", () => {
    expect(questionOf("Est-ce que ma correspondant est déjà passée? Pourquoi")).toBe("connection");
    expect(questionOf("Combien de temps de peau il me reste?")).toBe("break");
  });

  it.each(["", "  ", "?", "Tu connais un bon restaurant à Liège ?", "Raconte-moi une blague.", "Un ticket pour Liège s'il vous plaît.", "Vous pouvez avancer dans le fond du bus ?", "Combien coûte un abonnement ?", "ok"])(
    "does not guess: %j",
    (text) => {
      expect(questionOf(text)).toBeNull();
    },
  );
});
