import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUIDE } from "./guideContent.ts";

const steps = GUIDE.flatMap((g) => g.steps);

/** Words shown by the phone or by the Keolis app, not by Copibus. */
const OUTSIDE = ["Sur l'écran d'accueil", "Installer l'application", "Ajouter à l'écran d'accueil", "Mon planning", "Tout ajouter"];

/** The screens' source, where every button named by the guide must be found. */
const dir = new URL(".", import.meta.url);
const screens = readdirSync(dir)
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && !/^(Guide\.tsx|guideContent\.ts)$/.test(f))
  .map((f) => readFileSync(new URL(f, dir), "utf8"))
  .join("\n");

describe("guide", () => {
  it("has unique steps that point inside the app", () => {
    expect(new Set(steps.map((s) => s.id)).size).toBe(steps.length);
    for (const s of steps)
      if (s.go) expect(s.go.href).toMatch(/^#\/(today|week|scan|me|discover|course|gps|account|vault)(\?s=(depot|heures|voix|horsligne|donnees|apropos))?$/);
  });

  it("names buttons and words that are really on screen", () => {
    const quoted = steps.flatMap((s) => s.lines.flatMap((l) => [...l.matchAll(/« ([^»]+) »/g)].map((m) => m[1] ?? "")));
    expect(quoted.length).toBeGreaterThan(40);
    const missing = quoted.filter((q) => !OUTSIDE.includes(q) && !screens.includes(q));
    expect(missing).toEqual([]);
  });
});
