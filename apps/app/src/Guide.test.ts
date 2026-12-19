import { describe, expect, it } from "vitest";
import { GUIDE } from "./Guide.tsx";

describe("guide", () => {
  it("has unique steps that point inside the app", () => {
    expect(new Set(GUIDE.map((s) => s.id)).size).toBe(GUIDE.length);
    for (const s of GUIDE) if (s.go) expect(s.go.href).toMatch(/^#\/(today|week|scan|me|discover)(\?s=(depot|heures|voix|horsligne|donnees|apropos))?$/);
  });
});
