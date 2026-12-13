import { describe, expect, it } from "vitest";
import { spokenPlace, spokenText, displayStopName } from "./pronunciation.ts";

describe("pronunciation", () => {
  it("says TEC stop names the way drivers do", () => {
    expect(spokenPlace("LIEGE Gare des Guillemins - Quai C")).toBe("Liège, Gare des Guiyemin, quai C");
    expect(spokenPlace("LOUVEIGNE Tilleul")).toBe("Louveigné, Tilleul");
    expect(spokenPlace("REMOUCHAMPS Institut St-Raphaël")).toBe("Remouchamps, Institut Saint-Raphaël");
    expect(spokenPlace("XHORIS Rue St-Roch 24")).toBe("Horis, Rue Saint-Roch 24");
    expect(spokenPlace("TROOZ Gare S.N.C.B.")).toBe("Trô, Gare S N C B");
    expect(spokenPlace("LA REID Scierie")).toBe("La Reid, Scierie");
    expect(spokenPlace("TROU DE BRA 105")).toBe("Trou De Bra 105");
    expect(spokenPlace("Banneux Eglise")).toBe("Baneu Église");
    expect(spokenPlace("AYWAILLE Gare")).toBe("Aïwaille, Gare");
  });

  it("rewrites whole sentences, times included, and leaves plain French alone", () => {
    expect(spokenText("Prochain arrêt : SPRIMONT Fond Leval, dans 300 mètres.")).toBe("Prochain arrêt : Sprimont, Fond Leval, dans 300 mètres.");
    expect(spokenText("Départ à 06:51 de BANNEUX Home.")).toBe("Départ à 6 h 51 de Baneu, Home.");
    expect(spokenText("Fin à 17:00.")).toBe("Fin à 17 heures.");
    expect(spokenText("Correspondance à Aywaille gare : ligne 165, voyage 217.")).toBe("Correspondance à Aïwaille gare : ligne 165, voyage 217.");
    expect(spokenText("Pense à ta carte verte, quai C.")).toBe("Pense à ta carte verte, quai C.");
  });
});

describe("pronunciation, sentence end", () => {
  it("reads a town or an acronym right before the full stop", () => {
    expect(spokenText("Terminus : SPA.")).toBe("Terminus : Spa.");
    expect(spokenText("Terminus : Aywaille Gare SNCB.")).toBe("Terminus : Aïwaille Gare S N C B.");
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
