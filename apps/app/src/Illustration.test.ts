import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ILLUSTRATIONS } from "./Illustration.tsx";

const publicDir = new URL("../public", import.meta.url);

describe("Ève illustrations", () => {
  it("every picture ships as a small WebP file", () => {
    for (const pic of Object.values(ILLUSTRATIONS)) {
      const file = new URL(`.${pic.src}`, `${publicDir.href}/`);
      expect(existsSync(file), pic.src).toBe(true);
      const bytes = readFileSync(file);
      // RIFF....WEBP header, and light enough to precache for offline use.
      expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
      expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
      expect(bytes.length).toBeLessThan(60 * 1024);
    }
  });

  it("the service worker precaches WebP files", () => {
    const config = readFileSync(new URL("../vite.config.ts", import.meta.url), "utf8");
    expect(config).toMatch(/globPatterns:[^\n]*webp/);
  });
});
