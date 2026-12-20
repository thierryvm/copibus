import { describe, expect, it } from "vitest";
import { spokenPlace, spokenText, displayStopName } from "./pronunciation.ts";
import { LEXICON_TOWNS, LEXICON_VALIDATED, LEXICON_WORDS } from "./voiceLexicon.ts";

describe("pronunciation", () => {
  it("says TEC stop names the way drivers do", () => {
    expect(spokenPlace("LIEGE Gare des Guillemins - Quai C")).toBe("Liège, Gare des Guillemins, quai C");
    expect(spokenPlace("LOUVEIGNE Tilleul")).toBe("Louveigné, Tilleul");
    expect(spokenPlace("REMOUCHAMPS Institut St-Raphaël")).toBe("Remouchamp, Institut Saint-Raphaël");
    expect(spokenPlace("XHORIS Rue St-Roch 24")).toBe("Horis, Rue Saint-Rok 24");
    expect(spokenPlace("TROOZ Gare S.N.C.B.")).toBe("Trô, Gare S N C B");
    expect(spokenPlace("LA REID Scierie")).toBe("La Rèd, Scierie");
    expect(spokenPlace("TROU DE BRA 105")).toBe("Trou de Bra 105");
    expect(spokenPlace("Banneux Eglise")).toBe("Baneu Église");
    expect(spokenPlace("AYWAILLE Gare")).toBe("Èwaille, Gare");
  });

  it("rewrites whole sentences, times included, and leaves plain French alone", () => {
    expect(spokenText("Prochain arrêt : SPRIMONT Fond Leval, dans 300 mètres.")).toBe("Prochain arrêt : Sprimon, Fond Leval, dans 300 mètres.");
    expect(spokenText("Départ à 06:51 de BANNEUX Home.")).toBe("Départ à 6 heures 51 de Baneu, Home.");
    expect(spokenText("Fin à 17:00.")).toBe("Fin à 17 heures.");
    // Never "zéro six heures zéro zéro": whole hours alone, minutes without their zero.
    expect(spokenText("Départ à 06:00.")).toBe("Départ à 6 heures.");
    expect(spokenText("Départ à 06:05.")).toBe("Départ à 6 heures 5.");
    expect(spokenText("Départ à 6h00, puis 6h05, 6 h 05, 17h et 06 heures 00.")).toBe(
      "Départ à 6 heures, puis 6 heures 5, 6 heures 5, 17 heures et 6 heures.",
    );
    expect(spokenText("À 01:30 et 00:10.")).toBe("À 1 heure 30 et minuit 10.");
    expect(spokenText(spokenText("Départ à 06:05."))).toBe("Départ à 6 heures 5.");
    expect(spokenText("Correspondance à Aywaille gare : ligne 165, voyage 217.")).toBe("Correspondance à Èwaille gare : ligne 165, voyage 217.");
    expect(spokenText("Pense à ta carte verte, quai C.")).toBe("Pense à ta carte verte, quai C.");
  });
});

describe("pronunciation, sentence end", () => {
  it("reads a town or an acronym right before the full stop", () => {
    expect(spokenText("Terminus : SPA.")).toBe("Terminus : Spa.");
    expect(spokenText("Terminus : Aywaille Gare SNCB.")).toBe("Terminus : Èwaille Gare S N C B.");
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
    expect(LEXICON_VALIDATED).toEqual(["AWAN", "AYWAILLE", "BEAUFAYS", "FLORZE", "TROOZ"]);
    expect(spokenPlace("AYWAILLE Gare")).toBe("Èwaille, Gare");
    expect(spokenPlace("BEAUFAYS Route de Ninane")).toBe("Beaufailli, Route de Ninane");
    expect(spokenPlace("FLORZE Garage AB Liégeois")).toBe("Florzé, Garage A B Liégeois");
  });

  it("uses the lexicon for towns written normally too", () => {
    expect(spokenText("Direction Aywaille, puis Beaufays.")).toBe("Direction Èwaille, puis Beaufailli.");
    expect(spokenText("On rentre à La Reid.")).toBe("On rentre à La Rèd.");
  });

  it("reads tricky words inside stop names", () => {
    expect(spokenPlace("SPRIMONT Mater Deï")).toBe("Sprimon, Matèr Déi");
    expect(spokenPlace("THEUX Rue de Werbomont")).toBe("Teu, Rue de Vèrbomon");
    expect(spokenPlace("SPRIMONT Ogné")).toBe("Sprimon, Ogné");
    expect(spokenPlace("SPRIMONT Ognée")).toBe("Sprimon, Ogné");
  });

  it("keeps the Walloon xh read as an h", () => {
    expect(spokenPlace("XHORIS Rue St-Roch 24")).toBe("Horis, Rue Saint-Rok 24");
    expect(LEXICON_TOWNS.SPIXHE).toBe("Spihe");
    expect(LEXICON_WORDS["Xhigné"]).toBe("Higné");
  });

  it("never changes what the screen shows", () => {
    expect(displayStopName("AYWAILLE Gare")).toBe("Aywaille, Gare");
    expect(displayStopName("LA REID Institut Provincial")).toBe("La Reid, Institut Provincial");
  });
});

describe("what the speech engine is given", () => {
  it("never splits a name into syllables, which makes the engine drop sounds", () => {
    // Hyphens only in compound names ("Bra-sur-Lienne", "Saint-Rok"), never "Pè-pins-tèr".
    const compound = (key: string) => /[-\s]/.test(key) || key === "VIEUXVILLE";
    for (const [key, said] of [...Object.entries(LEXICON_TOWNS), ...Object.entries(LEXICON_WORDS)]) {
      if (said.includes("-")) expect(compound(key), `${key} → ${said}`).toBe(true);
    }
  });

  it("says Pepinster with its s, and the other names Thierry heard wrong", () => {
    expect(spokenPlace("BANNEUX Route de Pepinster")).toBe("Baneu, Route de Pépinnstère");
    expect(spokenPlace("AWAN Ecole")).toBe("Aouan, École");
    expect(spokenPlace("AYWAILLE Gare")).toBe("Èwaille, Gare");
    expect(spokenPlace("HARZE Rue du Wayai")).toBe("Harzé, Rue du Ouaïaï");
    expect(spokenPlace("THEUX St-Roch")).toBe("Teu, Saint-Rok");
  });

  it("never ends a lexicon word in a bare -er, which engines read as -é", () => {
    for (const said of [...Object.values(LEXICON_TOWNS), ...Object.values(LEXICON_WORDS)]) expect(said, said).not.toMatch(/er\b/);
  });

  it("reads a course number and a pope the way people do", () => {
    expect(spokenText("Course 64-3, ligne 64.")).toBe("Course 64 3, ligne 64.");
    expect(spokenPlace("BANNEUX Rue Jean-Paul II")).toBe("Baneu, Rue Jean-Paul Deux");
  });
});

describe("Trooz", () => {
  it("is said « trô », like « trop », wherever it appears", () => {
    expect(spokenText("Prochain arrêt : TROOZ Gare")).toBe("Prochain arrêt : Trô, Gare");
    expect(spokenText("Rue de Trooz")).toBe("Rue de Trô");
    expect(spokenText("Beaufays-Trooz-Nessonvaux")).toContain("Trô");
  });
});
