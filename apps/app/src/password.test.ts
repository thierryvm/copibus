import { describe, expect, it } from "vitest";
import { checkPassword, pwnedCount } from "./password.ts";

describe("account password", () => {
  it("wants length, not symbols", () => {
    expect(checkPassword("Court1!").ok).toBe(false);
    const phrase = checkPassword("le bus vert part tard");
    expect(phrase.ok).toBe(true);
    expect(phrase.strength).toBeGreaterThanOrEqual(3);
  });

  it("refuses the email, common words and sequences", () => {
    expect(checkPassword("thierry.dupont-2026x", "thierry.dupont@example.org").problems[0]).toMatch(/adresse e-mail/);
    expect(checkPassword("monCopibus2026!!").problems.join()).toMatch(/copibus/);
    expect(checkPassword("Zebre-12345-rouge").problems.join()).toMatch(/suites/);
  });

  it("asks Pwned Passwords with the hash prefix only", async () => {
    // SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
    let asked = "";
    const fake = (async (url: string) => {
      asked = url;
      return new Response("1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\n0000000000000000000000000000000000A:0\r\n");
    }) as typeof fetch;
    expect(await pwnedCount("password", fake)).toBe(9545824);
    expect(asked).toBe("https://api.pwnedpasswords.com/range/5BAA6");
    expect(await pwnedCount("le bus vert part tard", fake)).toBe(0);
  });

  it("does not block when the check cannot run", async () => {
    const down = (async () => {
      throw new TypeError("offline");
    }) as typeof fetch;
    expect(await pwnedCount("whatever", down)).toBeNull();
  });
});
