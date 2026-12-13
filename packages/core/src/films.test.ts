import { describe, expect, it } from "vitest";
import { courseFront, filmPhrase, findFilm } from "./films.ts";

describe("films", () => {
  it("reads a sheet code with or without leading zeros", () => {
    expect(findFilm("002")).toEqual({ line: null, label: "Pas en service" });
    expect(findFilm("408")).toEqual({ line: "64", label: "Liège Guillemins via Banneux" });
    expect(findFilm("999")).toBeNull();
  });

  it("says the film number and its text", () => {
    expect(filmPhrase("931")).toBe("Girouette 931, Beaufays-Trooz-Nessonvaux");
    expect(filmPhrase("998")).toBe("Girouette 998");
  });

  it("adds the sheet's route mention only when the film does not already say it", () => {
    expect(courseFront({ film: "408", via: "Banneux" })).toBe("Girouette 408, Liège Guillemins via Banneux");
    expect(courseFront({ film: "641", via: "La Reffe" })).toBe("Girouette 641, La Reid Institut provincial, via La Reffe");
    expect(courseFront({ via: "Banneux" })).toBe("Via Banneux");
    // "Lincé" is not said by "via Lincé-Reffe": the sheet's mention stays.
    expect(courseFront({ film: "515", via: "Lincé" })).toBe("Girouette 515, Remouchamps Gare via Lincé-Reffe, via Lincé");
    expect(courseFront({ film: "506", via: "Lincé" })).toBe("Girouette 506, Aywaille Gare via Lincé");
    expect(courseFront({})).toBeNull();
  });
});
