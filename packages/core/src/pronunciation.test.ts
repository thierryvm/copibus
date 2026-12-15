import { describe, expect, it } from "vitest";
import { spokenPlace, spokenText, displayStopName } from "./pronunciation.ts";
import { LEXICON_TOWNS, LEXICON_VALIDATED, LEXICON_WORDS } from "./voiceLexicon.ts";

describe("pronunciation", () => {
  it("says TEC stop names the way drivers do", () => {
    expect(spokenPlace("LIEGE Gare des Guillemins - Quai C")).toBe("Liège, Gare des Gui-ye-mins, quai C");
    expect(spokenPlace("LOUVEIGNE Tilleul")).toBe("Lou-vè-gne, Tilleul");
    expect(spokenPlace("REMOUCHAMPS Institut St-Raphaël")).toBe("Remou-champ, Institut Saint-Raphaël");
    expect(spokenPlace("XHORIS Rue St-Roch 24")).toBe("Horis, Rue Saint-Roch 24");
    expect(spokenPlace("TROOZ Gare S.N.C.B.")).toBe("Trôze, Gare S N C B");
    expect(spokenPlace("LA REID Scierie")).toBe("La Rèd, Scierie");
    expect(spokenPlace("TROU DE BRA 105")).toBe("Trou de Bra 105");
    expect(spokenPlace("Banneux Eglise")).toBe("Ba-neu Église");
    expect(spokenPlace("AYWAILLE Gare")).toBe("È-waille, Gare");
  });

  it("rewrites whole sentences, times included, and leaves plain French alone", () => {
    expect(spokenText("Prochain arrêt : SPRIMONT Fond Leval, dans 300 mètres.")).toBe("Prochain arrêt : Spri-mon, Fond Leval, dans 300 mètres.");
    expect(spokenText("Départ à 06:51 de BANNEUX Home.")).toBe("Départ à 6 h 51 de Ba-neu, Home.");
    expect(spokenText("Fin à 17:00.")).toBe("Fin à 17 heures.");
    expect(spokenText("Correspondance à Aywaille gare : ligne 165, voyage 217.")).toBe("Correspondance à È-waille gare : ligne 165, voyage 217.");
    expect(spokenText("Pense à ta carte verte, quai C.")).toBe("Pense à ta carte verte, quai C.");
  });
});

describe("pronunciation, sentence end", () => {
  it("reads a town or an acronym right before the full stop", () => {
    expect(spokenText("Terminus : SPA.")).toBe("Terminus : Spa.");
    expect(spokenText("Terminus : Aywaille Gare SNCB.")).toBe("Terminus : È-waille Gare S N C B.");
  });
});

describe("displayStopName", () => {
  it("writes the town of a TEC stop name normally, accents included", () => {
    expect(displayStopName("LIEGE Gare des Guillemins - Quai D")).toBe("Liège, Gare des Guillemins, quai D");
    expect(displayStopName("REMOUCHAMPS Gare")).toBe("Remouchamps, Gare");
    expect(displayStopName("LA REID Institut Provincial")).toBe("La Reid, Institut Provincial");
    expect(displayStopName("BANNEUX Eglise")).toBe("Banneux, Église");
    expect(displayStopName("GOMZE-ANDOUMONT Stinval")).toBe("Gomzé-Andoumont, Stinval");
  });

  it("leaves names already written normally", () => {
    expect(displayStopName("Banneux Dépôt")).toBe("Banneux Dépôt");
    expect(displayStopName("Aywaille Gare SNCB")).toBe("Aywaille Gare SNCB");
    expect(displayStopName("SNCB Gare")).toBe("SNCB Gare");
  });
});

describe("voice lexicon (docs/voix-eve)", () => {
  it("says the towns Thierry checked by ear the way he validated them", () => {
    expect(LEXICON_VALIDATED).toEqual(["AYWAILLE", "BEAUFAYS", "FLORZE"]);
    expect(spokenPlace("AYWAILLE Gare")).toBe("È-waille, Gare");
    expect(spokenPlace("BEAUFAYS Route de Ninane")).toBe("Beau-failli, Route de Ninane");
    expect(spokenPlace("FLORZE Garage AB Liégeois")).toBe("Florzé, Garage A B Liégeois");
  });

  it("uses the lexicon for towns written normally too", () => {
    expect(spokenText("Direction Aywaille, puis Beaufays.")).toBe("Direction È-waille, puis Beau-failli.");
    expect(spokenText("On rentre à La Reid.")).toBe("On rentre à La Rèd.");
  });

  it("reads tricky words inside stop names", () => {
    expect(spokenPlace("SPRIMONT Mater Deï")).toBe("Spri-mon, Mater Dé-i");
    expect(spokenPlace("THEUX Rue de Werbomont")).toBe("Teu, Rue de Vèr-bo-mon");
    expect(spokenPlace("SPRIMONT Ogné")).toBe("Spri-mon, O-gné");
    expect(spokenPlace("SPRIMONT Ognée")).toBe("Spri-mon, O-gné");
  });

  it("keeps the Walloon xh read as an h", () => {
    expect(spokenPlace("XHORIS Rue St-Roch 24")).toBe("Horis, Rue Saint-Roch 24");
    expect(LEXICON_TOWNS.SPIXHE).toBe("Spihe");
    expect(LEXICON_WORDS["Xhigné"]).toBe("Hi-gné");
  });

  it("never changes what the screen shows", () => {
    expect(displayStopName("AYWAILLE Gare")).toBe("Aywaille, Gare");
    expect(displayStopName("LA REID Institut Provincial")).toBe("La Reid, Institut Provincial");
  });
});
