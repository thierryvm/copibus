import { describe, expect, it } from "vitest";
import { questionOf, readQuestion, type EveQuestion } from "./eveQuestion.ts";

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

describe("the day and the service in the question", () => {
  const ask = (text: string) => readQuestion(text, "20261226", ["201", "202"]);

  it("reads the first real question asked on the road test (2026-12-26)", () => {
    expect(ask("Salut Ève, est-ce que tu peux me dire combien de pauses j'ai sur mon service de dimanche, sur le service 201 ?")).toEqual({ id: "break", ymd: "20261227", service: "201", all: true });
    expect(ask("Quelles sont mes pauses prévues demain ?")).toEqual({ id: "break", ymd: "20261227", service: null, all: true });
  });
  it.each([
    ["Je finis à quelle heure dimanche ?", "end", "20261227"],
    ["À quelle heure est mon premier départ demain ?", "departure", "20261227"],
    ["J'ai des correspondances après-demain ?", "connection", "20261228"],
    ["Quel bus j'ai demain ?", "vehicle", "20261227"],
    ["Quel service j'ai le 2 janvier ?", "next-duty", "20270102"],
    ["Et samedi ?", "next-duty", "20261226"],
    ["Mon prochain service", "next-duty", null],
  ])("%s", (text, id, ymd) => {
    expect(ask(text)).toMatchObject({ id, ymd });
  });
  it("tells a service from a bus line", () => {
    expect(ask("combien de pauses j'ai sur le 201")?.service).toBe("201");
    expect(ask("où est le bus 362")).toMatchObject({ id: "connection", service: null });
  });
  it.each(["J'ai travaillé hier ?", "Il fait beau demain ?", "Raconte-moi une blague dimanche", "Le restaurant est ouvert demain ?", "Quel service j'ai le 31 février ?"])("does not guess: %s", (text) => {
    expect(ask(text)).toBeNull();
  });
});
